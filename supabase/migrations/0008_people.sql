-- People: seats that cannot be passed, emails, confirmed addresses, recovery codes, who may export.

alter table members
  add column email_verified_at timestamptz,
  add column verify_token_hash text unique,
  add column verify_expires_at timestamptz,
  -- For members. Owners and admins always may, viewers never (src/lib/roles.ts).
  add column can_export boolean not null default false;
-- The link went out by email only, so using it proves the address.
alter table invites add column emailed boolean not null default false;

-- One row per email. The text is not kept: `payload_enc` holds what the template needs, encrypted,
-- until the provider took it or we gave up. "sent" means the provider took it, not that it arrived.
create table emails (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  invite_id uuid references invites(id) on delete cascade,   -- taking an invitation back also stops its email
  member_id uuid references members(id) on delete cascade,
  kind text not null check (kind in ('invite','verify','reset','password_changed','two_step_off','recovery_code_used','support_link')),
  to_email text not null,
  payload_enc text,
  dedupe_key text not null,
  status text not null default 'queued' check (status in ('queued','sent','failed')),
  message text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (tenant_id, dedupe_key),
  check (status = 'queued' or payload_enc is null)
);
create index emails_invite on emails (invite_id, created_at desc);

create table recovery_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  unique (member_id, code_hash)
);

alter table jobs drop constraint jobs_kind_check;
alter table jobs add constraint jobs_kind_check check (kind in ('audit','delivery','search','email'));

-- Saves an email and the work to send it together. The same key twice is one email.
create function queue_email(p_tenant uuid, p_kind text, p_to text, p_payload text, p_key text, p_invite uuid, p_member uuid) returns uuid
language plpgsql set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  insert into emails (tenant_id, kind, to_email, payload_enc, dedupe_key, invite_id, member_id)
    values (p_tenant, p_kind, p_to, p_payload, p_key, p_invite, p_member)
    on conflict (tenant_id, dedupe_key) do nothing returning id into v_id;
  if v_id is not null then
    insert into jobs (tenant_id, kind, target_id) values (p_tenant, 'email', v_id);
  end if;
  return v_id;
end $$;

-- Seats. In use: everyone with access, and every open invitation. Each function below locks the
-- company first, so two requests at one moment are decided one after the other, against the plan of
-- that moment. `p_limits` is the seats per plan from src/lib/plans.ts. A smaller plan removes nobody;
-- it only lets nobody new in until there is room.
create function seats_used(p_tenant uuid) returns int language sql stable set search_path = public, pg_temp as $$
  select ((select count(*) from members where tenant_id = p_tenant and active)
    + (select count(*) from invites where tenant_id = p_tenant and accepted_at is null and member_id is null and expires_at > now()))::int
$$;

-- Makes an invitation. Returns {id} or {problem}: closed, member, pending, full.
create function invite_member(p_tenant uuid, p_by uuid, p_email text, p_role text, p_token_hash text, p_expires timestamptz, p_emailed boolean, p_limits jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare t tenants%rowtype; v_id uuid;
begin
  select * into strict t from tenants where id = p_tenant for no key update;
  if t.plan_status in ('suspended','cancelled') then return '{"problem":"closed"}'; end if;
  if exists (select 1 from members where tenant_id = p_tenant and lower(email) = p_email) then return '{"problem":"member"}'; end if;
  if exists (select 1 from invites where tenant_id = p_tenant and email = p_email and accepted_at is null and member_id is null and expires_at > now()) then return '{"problem":"pending"}'; end if;
  if seats_used(p_tenant) >= (p_limits ->> t.plan)::int then return '{"problem":"full"}'; end if;
  delete from invites where tenant_id = p_tenant and email = p_email and accepted_at is null and member_id is null;
  insert into invites (tenant_id, email, role, token_hash, invited_by, expires_at, emailed)
    values (p_tenant, p_email, p_role, p_token_hash, p_by, p_expires, p_emailed) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- A new link for an invitation that is still waiting; the old link stops working. One that had run out needs a free seat again.
create function renew_invite(p_tenant uuid, p_by uuid, p_invite uuid, p_token_hash text, p_expires timestamptz, p_emailed boolean, p_limits jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare t tenants%rowtype; i invites%rowtype;
begin
  select * into strict t from tenants where id = p_tenant for no key update;
  select * into i from invites where id = p_invite and tenant_id = p_tenant and accepted_at is null and member_id is null for update;
  if i.id is null then return '{"problem":"gone"}'; end if;
  if t.plan_status in ('suspended','cancelled') then return '{"problem":"closed"}'; end if;
  if i.expires_at <= now() and seats_used(p_tenant) >= (p_limits ->> t.plan)::int then return '{"problem":"full"}'; end if;
  update invites set token_hash = p_token_hash, expires_at = p_expires, invited_by = p_by, emailed = p_emailed where id = i.id;
  return jsonb_build_object('id', i.id);
end $$;

-- Turns an invitation into a person, once. The company comes from the invitation alone. Whoever
-- invited them must still be allowed to give that role. Returns the member or {problem}: gone, closed, full, taken.
create function accept_invite(p_token_hash text, p_name text, p_password_hash text, p_limits jsonb) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare t tenants%rowtype; i invites%rowtype; m members%rowtype;
begin
  select t2.* into t from tenants t2 where t2.id = (select tenant_id from invites where token_hash = p_token_hash) for no key update;
  select * into i from invites where token_hash = p_token_hash and tenant_id = t.id and accepted_at is null and member_id is null and expires_at > now() for update;
  if i.id is null or not exists (select 1 from members x where x.id = i.invited_by and x.tenant_id = t.id and x.active
      and (x.role = 'owner' or (x.role = 'admin' and i.role in ('member','viewer')))) then
    return '{"problem":"gone"}';
  end if;
  if t.plan_status in ('suspended','cancelled') then return '{"problem":"closed"}'; end if;
  -- Their own seat was kept for them, so only people count here: after a move to a smaller plan the first ones to accept get in.
  if (select count(*) from members where tenant_id = t.id and active) >= (p_limits ->> t.plan)::int then return '{"problem":"full"}'; end if;
  begin
    insert into members (tenant_id, email, name, role, password_hash, email_verified_at)
      values (t.id, i.email, p_name, i.role, p_password_hash, case when i.emailed then now() end) returning * into m;
  exception when unique_violation then
    return '{"problem":"taken"}';
  end;
  update invites set accepted_at = now() where id = i.id;
  return jsonb_build_object('member', jsonb_build_object('id', m.id, 'tenant_id', m.tenant_id, 'password_hash', m.password_hash, 'totp_secret_enc', null, 'role', m.role));
end $$;

-- Changes role, access or the right to export; null leaves it as it is. `p_seen_role` is the role the
-- caller's right was checked against. Returns ok, gone, changed, closed or full.
create function change_member(p_tenant uuid, p_member uuid, p_seen_role text, p_role text, p_active boolean, p_can_export boolean, p_limits jsonb) returns text
language plpgsql set search_path = public, pg_temp as $$
declare t tenants%rowtype; m members%rowtype; v_role text;
begin
  select * into strict t from tenants where id = p_tenant for no key update;
  select * into m from members where id = p_member and tenant_id = p_tenant for update;
  if m.id is null then return 'gone'; end if;
  if m.role <> p_seen_role or m.role = 'owner' then return 'changed'; end if;
  if p_active and not m.active then
    if t.plan_status in ('suspended','cancelled') then return 'closed'; end if;
    if seats_used(p_tenant) >= (p_limits ->> t.plan)::int then return 'full'; end if;
  end if;
  v_role := coalesce(p_role, m.role);
  update members set role = v_role, active = coalesce(p_active, m.active),
    -- A new role starts without it.
    can_export = v_role = 'member' and coalesce(p_can_export, v_role = m.role and m.can_export)
    where id = m.id;
  if p_active is false then delete from sessions where member_id = m.id; end if;
  if p_active is false or v_role <> m.role then
    -- Links made for them, or by them, were based on the old access.
    delete from invites where tenant_id = p_tenant and (member_id = m.id or (invited_by = m.id and accepted_at is null));
  end if;
  return 'ok';
end $$;

-- As in 0005, with emails: they have no switch, and go out for a suspended company too, because its
-- people may still sign in and need a new password.
create or replace function claim_jobs(p_limit int) returns setof jobs language plpgsql set search_path = public, pg_temp as $$
declare
  j jobs%rowtype;
  v_note constant text := 'This did not finish after several tries.';
begin
  for j in
    update jobs set status = 'failed', last_error = 'Stopped: its worker ended on every try.'
    where id in (
      select x.id from jobs x where x.status = 'running' and x.attempts >= 5 and x.locked_at < now() - interval '5 minutes'
      order by x.id limit 20 for update skip locked
    )
    returning *
  loop
    if j.kind = 'audit' then
      update audits set status = 'failed', note = v_note, finished_at = now() where tenant_id = j.tenant_id and id = j.target_id and status = 'queued';
    elsif j.kind = 'delivery' then
      update deliveries set status = 'failed', message = v_note where tenant_id = j.tenant_id and id = j.target_id and status = 'pending';
    elsif j.kind = 'email' then
      update emails set status = 'failed', message = v_note, payload_enc = null where tenant_id = j.tenant_id and id = j.target_id and status = 'queued';
    else
      update runs set state = 'failed', message = v_note, ended_at = now() where tenant_id = j.tenant_id and id = j.target_id and state = 'queued' and cancelled_at is null;
    end if;
    insert into error_log (tenant_id, source, message) values (j.tenant_id, 'job ' || j.kind, j.last_error);
  end loop;

  return query
  update jobs set status = 'running', locked_at = now(), attempts = jobs.attempts + 1
  where jobs.id in (
    select x.id from jobs x
    where ((x.status = 'pending' and x.run_at <= now())
       or (x.status = 'running' and x.attempts < 5 and x.locked_at < now() - interval '5 minutes'))
      and not exists (select 1 from platform_switches s where s.paused
        and s.name = case x.kind when 'audit' then 'checks' when 'delivery' then 'crm' when 'search' then 'search' end)
      and (x.kind = 'email' or not exists (select 1 from tenants t where t.id = x.tenant_id and t.plan_status = 'suspended'))
    order by (select count(*) from jobs r where r.tenant_id = x.tenant_id and r.status = 'running'), x.run_at, x.id
    limit least(greatest(p_limit, 1), 20)
    for update skip locked
  )
  returning jobs.*;
end $$;

do $$
declare x text;
begin
  foreach x in array array['emails','recovery_codes'] loop
    execute format('alter table %I enable row level security', x);
    execute format('revoke all on %I from public, anon, authenticated', x);
    execute format('grant select, insert, update, delete on %I to service_role', x);
  end loop;
  foreach x in array array['queue_email(uuid, text, text, text, text, uuid, uuid)', 'seats_used(uuid)', 'invite_member(uuid, uuid, text, text, text, timestamptz, boolean, jsonb)',
    'renew_invite(uuid, uuid, uuid, text, timestamptz, boolean, jsonb)', 'accept_invite(text, text, text, jsonb)', 'change_member(uuid, uuid, text, text, boolean, boolean, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', x);
    execute format('grant execute on function %s to service_role', x);
  end loop;
end $$;
