-- MTK staff: named people, their sessions, what each role may do, and a log the app cannot rewrite.
--
-- Every change staff make goes through a function below. Each asks `staff_act` first, which checks the
-- session, the role, a recent second step and a reason, and writes the log in the same transaction.
-- The functions run with their owner's rights, and the app's own rights on what they change are taken
-- away, so a route that forgets to ask is refused here. Whoever holds the database password, or the
-- server key and the will to misuse it, is not stopped by this.

create table staff (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(email)),
  name text not null check (char_length(name) between 2 and 80),
  role text not null check (role in ('owner','admin','support')),
  active boolean not null default true,
  password_hash text,
  totp_secret_enc text,
  totp_last_step bigint not null default 0,
  -- One link at a time: the first password, or a new one.
  link_hash text unique,
  link_expires_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz
);
create table staff_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  staff_id uuid not null references staff(id) on delete cascade,
  totp_ok boolean not null default false,
  confirmed_at timestamptz,   -- when a second step was last entered here
  device text not null default 'Unknown device',
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index staff_sessions_staff on staff_sessions (staff_id);
create table staff_codes (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  unique (staff_id, code_hash)
);
-- Names are copied, and nothing refers to another table, so deleting a person or a company leaves this as it was.
create table staff_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('admin','security')),
  staff_id uuid,
  name text,
  role text,
  action text not null,
  company uuid,
  company_name text,
  target text,
  detail jsonb not null default '{}',
  reason text,
  network text
);
create index staff_log_kind on staff_log (kind, id desc);
create index staff_log_company on staff_log (company, id desc) where company is not null;

-- What a company may use or how much, when it differs from its plan.
alter table tenants add column limits jsonb not null default '{}';
create table company_features (
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null references platform_switches(name),
  enabled boolean not null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, name)
);

-- The same list as src/lib/staff.ts; scripts/check-staff.mjs compares them.
create function staff_can(p_role text, p_permission text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_permission = any (case p_role
    when 'support' then array['companies.read','invoices.read','work.read','jobs.retry','owners.recover']
    when 'admin' then array['companies.read','invoices.read','work.read','jobs.retry','owners.recover','owners.link','usage.read','staff.read','log.read',
      'plans.manage','companies.suspend','limits.manage','features.manage','payments.confirm']
    when 'owner' then array['companies.read','invoices.read','work.read','jobs.retry','owners.recover','owners.link','usage.read','staff.read','log.read',
      'plans.manage','companies.suspend','limits.manage','features.manage','payments.confirm','switches.manage','staff.manage']
  end), false)
$$;

-- May this session do this now? If so it is written down, for staff and, without name or reason, for the company.
create function staff_act(p_session uuid, p_permission text, p_action text, p_company uuid, p_target text, p_detail jsonb, p_reason text, p_network text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare s staff%rowtype; ss staff_sessions%rowtype;
begin
  select * into ss from staff_sessions where id = p_session and totp_ok and expires_at > now() and last_seen_at > now() - interval '30 minutes';
  select * into s from staff where id = ss.staff_id and active and totp_secret_enc is not null;
  if s.id is null then raise exception 'STAFF:session'; end if;
  if not staff_can(s.role, p_permission) then raise exception 'STAFF:denied'; end if;
  if ss.confirmed_at is null or ss.confirmed_at < now() - interval '10 minutes' then raise exception 'STAFF:confirm'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'STAFF:reason'; end if;
  insert into staff_log (kind, staff_id, name, role, action, company, company_name, target, detail, reason, network)
    values ('admin', s.id, s.name, s.role, p_action, p_company, (select name from tenants where id = p_company), p_target, coalesce(p_detail, '{}'), left(btrim(p_reason), 300), p_network);
  if p_company is not null then
    insert into audit_log (tenant_id, actor, action, target, detail) values (p_company, 'staff', p_action, p_target, p_detail);
  end if;
  return s.id;
end $$;

-- Sign-ins, refusals and changes to one's own account. Cannot be used to write a change that staff_act should have checked.
create function staff_event(p_staff uuid, p_action text, p_detail jsonb, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_action !~ '^(signin|access|password|two_step|session)\.' then raise exception 'Not a security event: %', p_action; end if;
  insert into staff_log (kind, staff_id, name, role, action, detail, network)
    select 'security', p_staff, s.name, s.role, p_action, coalesce(p_detail, '{}'), p_network from (select 1) one left join staff s on s.id = p_staff;
end $$;

create function staff_set_plan(p_session uuid, p_tenant uuid, p_plan text, p_status text, p_was_plan text, p_was_status text, p_currency text, p_price bigint, p_reason text, p_network text) returns date
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenants%rowtype; v_stop boolean;
begin
  select * into t from tenants where id = p_tenant for update;
  if t.id is null then raise exception 'STAFF:gone'; end if;
  v_stop := p_plan = t.plan and p_status <> t.plan_status and 'suspended' in (p_status, t.plan_status) and p_status <> 'cancelled';
  if p_status not in ('pilot','active','suspended','cancelled') or (p_status in ('pilot','active') and (p_plan = 'pilot') <> (p_status = 'pilot')) then raise exception 'STAFF:invalid'; end if;
  perform staff_act(p_session, case when v_stop then 'companies.suspend' else 'plans.manage' end,
    case when p_status = 'suspended' and v_stop then 'company.suspended' when v_stop then 'company.reactivated' else 'plan.changed' end,
    p_tenant, null, jsonb_build_object('plan', p_plan, 'status', p_status, 'was_plan', t.plan, 'was_status', t.plan_status), p_reason, p_network);
  if t.plan <> p_was_plan or t.plan_status <> p_was_status then raise exception 'STAFF:changed'; end if;
  return set_plan(p_tenant, p_plan, p_status, p_currency, p_price);
end $$;

-- `p_limits` holds audits, drafts and seats; null means as in the plan.
create function staff_set_limits(p_session uuid, p_tenant uuid, p_limits jsonb, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb := jsonb_strip_nulls(p_limits); t tenants%rowtype;
begin
  select * into t from tenants where id = p_tenant for update;
  if t.id is null then raise exception 'STAFF:gone'; end if;
  if exists (select 1 from jsonb_each(v) e where e.key not in ('audits','drafts','seats') or jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^\d{1,6}$')
    or coalesce((v ->> 'seats')::int, 1) < 1 then raise exception 'STAFF:invalid'; end if;
  perform staff_act(p_session, 'limits.manage', 'company.limits_changed', p_tenant, null, jsonb_build_object('limits', v, 'was', t.limits), p_reason, p_network);
  update tenants set limits = v where id = p_tenant;
end $$;

create function staff_set_feature(p_session uuid, p_tenant uuid, p_name text, p_enabled boolean, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from tenants where id = p_tenant) then raise exception 'STAFF:gone'; end if;
  perform staff_act(p_session, 'features.manage', case when p_enabled then 'feature.on' else 'feature.off' end, p_tenant, p_name, '{}', p_reason, p_network);
  insert into company_features (tenant_id, name, enabled) values (p_tenant, p_name, p_enabled)
    on conflict (tenant_id, name) do update set enabled = excluded.enabled, updated_at = now();
end $$;

-- Only an open invoice, once.
create function staff_settle_invoice(p_session uuid, p_invoice uuid, p_paid boolean, p_reference text, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare i invoices%rowtype;
begin
  update invoices set status = case when p_paid then 'paid' else 'void' end, reference = p_reference, paid_at = case when p_paid then now() end
    where id = p_invoice and status = 'open' returning * into i;
  perform staff_act(p_session, 'payments.confirm', case when p_paid then 'invoice.paid' else 'invoice.void' end, i.tenant_id, i.number,
    jsonb_build_object('reference', p_reference, 'total', i.total, 'currency', i.currency), p_reason, p_network);
  if i.id is null then raise exception 'STAFF:gone'; end if;
end $$;

create function staff_set_switch(p_session uuid, p_name text, p_paused boolean, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform staff_act(p_session, 'switches.manage', case when p_paused then 'switch.paused' else 'switch.started' end, null, p_name, '{}', p_reason, p_network);
  update platform_switches set paused = p_paused, reason = btrim(p_reason), updated_at = now() where name = p_name;
  if not found then raise exception 'STAFF:gone'; end if;
end $$;

-- Starts work that failed for good again, with the record it belongs to. An email cannot be: its text is gone by then.
create function staff_retry_job(p_session uuid, p_job bigint, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare j jobs%rowtype; v_ok boolean := false;
begin
  select * into j from jobs where id = p_job and status = 'failed' and kind <> 'email' for update;
  perform staff_act(p_session, 'jobs.retry', 'job.retried', j.tenant_id, p_job::text, jsonb_build_object('kind', j.kind), p_reason, p_network);
  if j.kind = 'audit' then
    update audits set status = 'queued', note = null, finished_at = null where id = j.target_id and tenant_id = j.tenant_id and status = 'failed';
    v_ok := found;
  elsif j.kind = 'delivery' then
    update deliveries set status = 'pending', message = null where id = j.target_id and tenant_id = j.tenant_id and status = 'failed';
    v_ok := found;
  elsif j.kind = 'search' then
    update runs set state = 'queued', message = null, ended_at = null where id = j.target_id and tenant_id = j.tenant_id and state = 'failed' and cancelled_at is null;
    v_ok := found;
  end if;
  if not v_ok then raise exception 'STAFF:changed'; end if;
  update jobs set status = 'pending', attempts = 0, run_at = now(), locked_at = null, last_error = null where id = j.id;
end $$;

create function staff_invite(p_session uuid, p_email text, p_name text, p_role text, p_link_hash text, p_expires timestamptz, p_reason text, p_network text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  insert into staff (email, name, role, link_hash, link_expires_at) values (p_email, p_name, p_role, p_link_hash, p_expires) on conflict (email) do nothing returning id into v_id;
  perform staff_act(p_session, 'staff.manage', 'staff.added', null, p_email, jsonb_build_object('role', p_role), p_reason, p_network);
  if v_id is null then raise exception 'STAFF:taken'; end if;
  return v_id;
end $$;

-- Role, access, a new link, or a lost authenticator; null and false leave things as they are. Nobody changes
-- themselves here, so whoever acts is an owner who can still sign in, and one always remains.
create function staff_change(p_session uuid, p_id uuid, p_was text, p_role text, p_active boolean, p_clear_two_step boolean, p_link_hash text, p_expires timestamptz, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s staff%rowtype; v_actor uuid;
begin
  -- One at a time, before the session is looked at: of two owners removing each other, the second is no longer staff.
  perform pg_advisory_xact_lock(hashtext('staff_change'));
  select * into s from staff where id = p_id for update;
  v_actor := staff_act(p_session, 'staff.manage', 'staff.changed', null, s.email, jsonb_strip_nulls(jsonb_build_object('was_role', s.role, 'role', p_role, 'active', p_active,
    'two_step_cleared', nullif(p_clear_two_step, false), 'new_link', case when p_link_hash is not null then true end)), p_reason, p_network);
  if s.id is null then raise exception 'STAFF:gone'; end if;
  if s.id = v_actor then raise exception 'STAFF:self'; end if;
  if s.role <> p_was then raise exception 'STAFF:changed'; end if;
  update staff set role = coalesce(p_role, role), active = coalesce(p_active, active),
    totp_secret_enc = case when p_clear_two_step then null else totp_secret_enc end,
    link_hash = case when p_active is false then null else coalesce(p_link_hash, link_hash) end, link_expires_at = coalesce(p_expires, link_expires_at)
    where id = s.id;
  if p_active is false or p_clear_two_step then delete from staff_sessions where staff_id = s.id; end if;
  if p_clear_two_step then delete from staff_codes where staff_id = s.id; end if;
end $$;

-- For scripts/staff-owner.mjs: the first owner, or a new start after every owner was switched off in the
-- database by hand. Refused while there is an owner who can sign in.
create function staff_from_server(p_email text, p_name text, p_link_hash text, p_expires timestamptz) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform pg_advisory_xact_lock(hashtext('staff_change'));
  if exists (select 1 from staff where role = 'owner' and active and totp_secret_enc is not null) then return 'refused'; end if;
  insert into staff (email, name, role, link_hash, link_expires_at) values (lower(p_email), p_name, 'owner', p_link_hash, p_expires)
    on conflict (email) do update set role = 'owner', active = true, password_hash = null, totp_secret_enc = null, link_hash = excluded.link_hash, link_expires_at = excluded.link_expires_at;
  insert into staff_log (kind, action, target) values ('admin', 'staff.owner_from_server', lower(p_email));
  return 'made';
end $$;

-- Overdue invoices, decided by the nightly job. Never touches a pilot, suspended or closed company.
create function set_overdue(p_tenant uuid, p_late boolean) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update tenants set plan_status = case when p_late then 'past_due' else 'active' end
    where id = p_tenant and plan_status = case when p_late then 'active' else 'past_due' end;
  return found;
end $$;

create function staff_log_expire() returns void language sql security definer set search_path = public, pg_temp as $$
  delete from staff_log where at < now() - interval '2 years'
$$;

-- What staff see: names, plans and totals. Nothing a company stored about a business, and no error text, which can quote it.
drop function platform_health();
create function staff_overview() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'companies', (select coalesce(jsonb_object_agg(plan_status, n), '{}') from (select plan_status, count(*) n from tenants group by 1) x),
    'invoices', (select jsonb_build_object('open', count(*), 'late', count(*) filter (where created_at < now() - interval '14 days')) from invoices where status = 'open'),
    'queue', (select jsonb_build_object('waiting', count(*) filter (where status = 'pending'), 'running', count(*) filter (where status = 'running'),
        'stuck', count(*) filter (where status = 'running' and locked_at < now() - interval '10 minutes'),
        'oldestWaitingMinutes', coalesce(round(extract(epoch from now() - min(run_at) filter (where status = 'pending' and run_at <= now())) / 60), 0)) from jobs),
    'last24h', (select jsonb_build_object('done', count(*) filter (where status = 'done'), 'failed', count(*) filter (where status = 'failed')) from jobs where run_at >= now() - interval '1 day'),
    'errors24h', (select coalesce(jsonb_object_agg(source, n), '{}') from (select source, count(*) n from error_log where at >= now() - interval '1 day' group by source) e),
    'aiMonthUsd', (select round(coalesce(sum(cost_micros), 0) / 1000000.0, 2) from ai_runs where created_at >= date_trunc('month', now())),
    'switches', (select jsonb_agg(jsonb_build_object('name', name, 'paused', paused, 'reason', reason, 'updated_at', updated_at) order by name) from platform_switches)
  )
$$;

create function staff_companies(p_id uuid default null) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with month as (select date_trunc('month', now()) as at)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'country', t.country, 'plan', t.plan, 'plan_status', t.plan_status, 'active_since', t.active_since,
      'created_at', t.created_at, 'limits', t.limits, 'require_two_step', t.require_two_step,
      'owner', (select jsonb_build_object('name', name, 'email', email, 'two_step', totp_secret_enc is not null) from members where tenant_id = t.id and role = 'owner' order by created_at limit 1),
      'off', (select coalesce(jsonb_agg(name order by name), '[]') from company_features where tenant_id = t.id and not enabled),
      'seats', seats_used(t.id),
      'prospects', (select count(*) from prospects where tenant_id = t.id),
      'checksMonth', (select count(*) from audits, month where tenant_id = t.id and status <> 'cancelled' and created_at >= month.at),
      'draftsMonth', (select count(*) from ai_runs, month where tenant_id = t.id and status <> 'failed' and created_at >= month.at),
      'aiMonthUsd', (select round(coalesce(sum(cost_micros), 0) / 1000000.0, 2) from ai_runs, month where tenant_id = t.id and created_at >= month.at),
      'searchesMonth', (select count(*) from runs, month where tenant_id = t.id and kind = 'search' and created_at >= month.at),
      'sendsMonth', (select count(*) from deliveries, month where tenant_id = t.id and created_at >= month.at),
      'openInvoices', (select count(*) from invoices where tenant_id = t.id and status = 'open')) order by t.created_at, t.id), '[]')
  from tenants t where p_id is null or t.id = p_id
$$;

create function staff_usage() returns jsonb language sql stable set search_path = public, pg_temp as $$
  with month as (select date_trunc('month', now()) as at)
  select jsonb_build_object(
    'ai', (select coalesce(jsonb_agg(x order by x.model), '[]') from (select model, count(*) calls, count(*) filter (where status = 'failed') failed,
        round(sum(cost_micros) / 1000000.0, 2) usd, coalesce(sum(input_tokens), 0) input_tokens, coalesce(sum(output_tokens), 0) output_tokens from ai_runs, month where created_at >= month.at group by model) x),
    'searches', (select jsonb_build_object('run', count(*), 'failed', count(*) filter (where state = 'failed'), 'found', coalesce(sum(found), 0)) from runs, month where kind = 'search' and created_at >= month.at),
    'checks', (select jsonb_build_object('done', count(*) filter (where status = 'done'), 'failed', count(*) filter (where status = 'failed'), 'waiting', count(*) filter (where status = 'queued')) from audits, month where created_at >= month.at),
    'emails', (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'failed', count(*) filter (where status = 'failed')) from emails, month where created_at >= month.at),
    'sends', (select jsonb_build_object('sent', count(*) filter (where status = 'sent'), 'failed', count(*) filter (where status = 'failed')) from deliveries, month where created_at >= month.at))
$$;

create function staff_jobs() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'waiting', (select coalesce(jsonb_object_agg(kind, n), '{}') from (select kind, count(*) n from jobs where status in ('pending','running') group by kind) w),
    'jobs', (select coalesce(jsonb_agg(x order by x.id desc), '[]') from (
      select j.id, j.kind, j.attempts, j.run_at, t.id as company, t.name as company_name, j.last_error like 'Stopped:%' as crashed, j.kind <> 'email' as can_retry
      from jobs j join tenants t on t.id = j.tenant_id where j.status = 'failed' order by j.id desc limit 200) x))
$$;

-- A company's own seat limit goes before its plan's, and a feature that is off holds its work back, in the functions of 0008.
do $$
declare f text; v_old text; v_new text;
begin
  foreach f in array array['invite_member', 'renew_invite', 'accept_invite', 'change_member'] loop
    select pg_get_functiondef(oid) into v_old from pg_proc where proname = f and pronamespace = 'public'::regnamespace;
    v_new := replace(v_old, '(p_limits ->> t.plan)::int', 'coalesce((t.limits ->> ''seats'')::int, (p_limits ->> t.plan)::int)');
    if v_new = v_old then raise exception 'Nothing to change in %', f; end if;
    execute v_new;
  end loop;
  select pg_get_functiondef(oid) into v_old from pg_proc where proname = 'claim_jobs' and pronamespace = 'public'::regnamespace;
  v_new := replace(v_old, 'and (x.kind = ''email'' or', 'and not exists (select 1 from company_features c where c.tenant_id = x.tenant_id and not c.enabled
        and c.name = case x.kind when ''audit'' then ''checks'' when ''delivery'' then ''crm'' when ''search'' then ''search'' end)
      and (x.kind = ''email'' or');
  if v_new = v_old then raise exception 'Nothing to change in claim_jobs'; end if;
  execute v_new;
end $$;

do $$
declare x text;
begin
  foreach x in array array['staff','staff_sessions','staff_codes','staff_log','company_features'] loop
    execute format('alter table %I enable row level security', x);
    execute format('revoke all on %I from public, anon, authenticated, service_role', x);
    execute format('grant select on %I to service_role', x);
  end loop;
  foreach x in array array['staff_can(text, text)', 'staff_act(uuid, text, text, uuid, text, jsonb, text, text)', 'staff_event(uuid, text, jsonb, text)', 'staff_set_plan(uuid, uuid, text, text, text, text, text, bigint, text, text)',
    'staff_set_limits(uuid, uuid, jsonb, text, text)', 'staff_set_feature(uuid, uuid, text, boolean, text, text)', 'staff_settle_invoice(uuid, uuid, boolean, text, text, text)', 'staff_set_switch(uuid, text, boolean, text, text)',
    'staff_retry_job(uuid, bigint, text, text)', 'staff_invite(uuid, text, text, text, text, timestamptz, text, text)', 'staff_change(uuid, uuid, text, text, boolean, boolean, text, timestamptz, text, text)',
    'staff_from_server(text, text, text, timestamptz)', 'set_overdue(uuid, boolean)', 'staff_log_expire()', 'staff_overview()', 'staff_companies(uuid)', 'staff_usage()', 'staff_jobs()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', x);
    execute format('grant execute on function %s to service_role', x);
  end loop;
end $$;
-- A person's own password, second step and link. Not who they are, their role, or whether they are staff.
grant update (password_hash, totp_secret_enc, totp_last_step, link_hash, link_expires_at, last_seen_at) on staff to service_role;
grant insert, update, delete on staff_sessions, staff_codes to service_role;

-- Only the functions above change these now.
revoke all on function set_plan(uuid, text, text, text, bigint) from service_role;
revoke insert, update, delete, truncate on platform_switches from service_role;
revoke update on invoices from service_role;
revoke update (status, reference, paid_at) on invoices from service_role;
revoke insert, update on tenants from service_role;
grant insert (name, slug, country, timezone) on tenants to service_role;
grant update (name, slug, country, timezone, sender_name, sender_about, sender_address, ai_daily_cents, ai_monthly_cents, require_two_step) on tenants to service_role;
