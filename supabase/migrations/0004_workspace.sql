-- Working the list: notes, tasks, tags, owners, saved views, merging, runs that can be cancelled,
-- repeating searches, proposals with approval, a do-not-contact list, CRM events and staff switches.

-- Lets staff stop one kind of work for every company at once (docs/OPERATIONS.md).
create table platform_switches (
  name text primary key check (name in ('search','checks','ai','crm','concepts')),
  paused boolean not null default false,
  reason text,
  updated_at timestamptz not null default now()
);
insert into platform_switches (name) values ('search'), ('checks'), ('ai'), ('crm'), ('concepts');

-- The last day a bought or licensed list may be used. The daily job then deletes what came from it.
alter table imports add column rights_until date;
create index imports_rights on imports (rights_until) where rights_until is not null;
alter table tenants add column require_two_step boolean not null default false;

alter table prospects
  add column tags jsonb not null default '[]',
  add column assigned_to uuid,
  -- A read-only copy of the deal stage in the company's CRM. The CRM decides it.
  add column crm_stage text,
  add column crm_stage_at timestamptz,
  add foreign key (tenant_id, assigned_to) references members (tenant_id, id);
create index prospects_assigned on prospects (tenant_id, assigned_to) where assigned_to is not null;
create index prospects_tags on prospects using gin (tags);

create table notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  member_id uuid references members(id) on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);
create index notes_prospect on notes (prospect_id, created_at desc);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  title text not null check (char_length(title) between 2 and 200),
  due_on date,
  assigned_to uuid,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade,
  foreign key (tenant_id, assigned_to) references members (tenant_id, id)
);
create index tasks_open on tasks (tenant_id, due_on) where done_at is null;
create index tasks_prospect on tasks (prospect_id);

create table saved_views (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  filters jsonb not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, name)
);

-- Searches that repeat. `next_run_at` moves forward each time one is queued.
create table searches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  params jsonb not null,   -- country, city, trade, keyword, limit
  label text not null,
  every_days int not null check (every_days in (7, 30)),
  paused boolean not null default false,
  next_run_at timestamptz not null,
  created_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index searches_due on searches (next_run_at) where not paused;

-- One batch of website checks or one search. A check run's progress is counted from its audits.
create table runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null check (kind in ('check','search')),
  label text not null,
  params jsonb,
  search_id uuid references searches(id) on delete set null,
  -- Searches only; check runs are counted.
  state text not null default 'queued' check (state in ('queued','succeeded','failed')),
  found int not null default 0,
  added int not null default 0,
  duplicates int not null default 0,
  message text,
  created_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  cancelled_at timestamptz,
  unique (tenant_id, id)
);
create index runs_tenant on runs (tenant_id, created_at desc);

alter table audits
  add column run_id uuid references runs(id) on delete set null,
  -- Every page opened, so a reader can see how much of the website a finding rests on.
  add column pages jsonb not null default '[]';
alter table audits drop constraint audits_status_check;
alter table audits add constraint audits_status_check check (status in ('queued','done','failed','cancelled'));
create index audits_run on audits (run_id) where run_id is not null;
alter table jobs drop constraint jobs_kind_check;
alter table jobs add constraint jobs_kind_check check (kind in ('audit','delivery','search'));

-- Agreed price range of an offer, in minor units. A proposal cannot leave it.
alter table offers
  add column price_min bigint check (price_min >= 0),
  add column price_max bigint,
  add column currency text check (currency in ('PKR','USD','GBP','AED','SAR','CAD')),
  add constraint offers_price check ((price_min is null and price_max is null and currency is null) or (price_min is not null and price_max >= price_min and currency is not null));

create table proposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  content jsonb not null,
  state text not null default 'draft' check (state in ('draft','review','approved')),
  -- Goes up on every edit. Approval names the version that was read, so nothing changes unseen.
  version int not null default 1,
  created_by uuid references members(id) on delete set null,
  approved_by uuid references members(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);
create index proposals_tenant on proposals (tenant_id, updated_at desc);
create index proposals_prospect on proposals (prospect_id);

create table crm_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null,
  prospect_id uuid not null,
  event_id text not null check (char_length(event_id) between 1 and 120),
  stage text not null,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, connection_id, event_id),
  foreign key (tenant_id, connection_id) references connections (tenant_id, id) on delete cascade,
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);

-- People who asked not to be contacted. Outlives the prospect, so a deleted business that is
-- imported again stays out. Only hashes are kept: enough to recognise a contact, not to use one.
create table suppressions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  channel text not null check (channel in ('phone','email','domain','business')),
  value_hash text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, channel, value_hash)
);

create function contact_hash(p_tenant uuid, p_channel text, p_value text) returns text language sql immutable set search_path = pg_catalog as $$
  select encode(sha256(convert_to(p_tenant::text || ':' || p_channel || ':' || lower(p_value), 'UTF8')), 'hex')
$$;

create function suppress_prospect(p_tenant uuid, p_prospect uuid) returns void language sql set search_path = public, pg_temp as $$
  insert into suppressions (tenant_id, channel, value_hash)
  select p_tenant, v.channel, contact_hash(p_tenant, v.channel, v.value)
  from prospects p, lateral (values ('phone', p.phone_e164), ('email', p.email), ('domain', p.domain), ('business', p.name_key || '|' || p.city_key)) v(channel, value)
  where p.tenant_id = p_tenant and p.id = p_prospect and v.value is not null
  on conflict do nothing
$$;

create function contact_suppressed(p_tenant uuid, p_phone text, p_email text, p_domain text, p_name_key text, p_city_key text) returns boolean
language sql stable set search_path = public, pg_temp as $$
  select exists (
    select 1 from suppressions s
    join (values ('phone', p_phone), ('email', p_email), ('domain', p_domain), ('business', p_name_key || '|' || p_city_key)) v(channel, value)
      on s.channel = v.channel and s.value_hash = contact_hash(p_tenant, v.channel, v.value)
    where s.tenant_id = p_tenant)
$$;

create function is_suppressed(p_tenant uuid, p_prospect uuid) returns boolean language sql stable set search_path = public, pg_temp as $$
  select exists (select 1 from reviews where tenant_id = p_tenant and prospect_id = p_prospect and reason = 'no_contact')
    or exists (select 1 from prospects p where p.tenant_id = p_tenant and p.id = p_prospect
               and contact_suppressed(p_tenant, p.phone_e164, p.email, p.domain, p.name_key, p.city_key))
$$;

-- In the database, so no route can record the request and forget the list.
create function review_suppresses() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  perform suppress_prospect(new.tenant_id, new.prospect_id);
  return new;
end $$;
create trigger reviews_no_contact after insert on reviews for each row when (new.reason = 'no_contact') execute function review_suppresses();
select suppress_prospect(tenant_id, prospect_id) from reviews where reason = 'no_contact';

-- As in 0001, and rows on the do-not-contact list are left out and counted. The last day a list may
-- be used is saved with it, so a list can never be kept without its end date.
drop function import_prospects(uuid, uuid, text, text, jsonb, boolean);
create function import_prospects(p_tenant uuid, p_member uuid, p_kind text, p_source text, p_rows jsonb, p_dry boolean, p_until date default null)
returns jsonb language plpgsql set search_path = public, pg_temp set enable_seqscan = off as $$
declare
  v_import uuid;
  v_created int := 0;
  v_dupes jsonb := '[]';
  v_dupe_count int := 0;
  v_suppressed int := 0;
  v_match text;
  r record;
begin
  perform pg_advisory_xact_lock(hashtextextended('import:' || p_tenant::text, 0));
  begin
    insert into imports (tenant_id, source_kind, source_name, rights_confirmed_by, rights_until)
      values (p_tenant, p_kind, p_source, p_member, p_until) returning id into v_import;
    for r in
      select * from jsonb_to_recordset(p_rows) as x(
        line int, name text, website text, phone_e164 text, email text, industry text, trade text, address text,
        city text, region text, country text, name_key text, city_key text, domain text)
      order by line
    loop
      select m.name into v_match from (
        (select p.name from prospects p
          where p.phone_e164 = r.phone_e164 and p.tenant_id is not distinct from p_tenant
            and (p.city_key = r.city_key or p.city_key = '' or r.city_key = '') limit 1)
        union all
        (select p.name from prospects p
          where p.domain = r.domain and p.tenant_id is not distinct from p_tenant
            and (p.city_key = r.city_key or p.city_key = '' or r.city_key = '') limit 1)
        union all
        (select p.name from prospects p
          where p.name_key = r.name_key and p.tenant_id is not distinct from p_tenant and p.city_key = r.city_key
            and (p.phone_e164 is null or r.phone_e164 is null or p.phone_e164 = r.phone_e164)
            and (p.domain is null or r.domain is null or p.domain = r.domain) limit 1)
      ) m limit 1;
      if found then
        v_dupe_count := v_dupe_count + 1;
        if v_dupe_count <= 20 then
          v_dupes := v_dupes || jsonb_build_object('line', r.line, 'name', r.name, 'matches', v_match);
        end if;
      elsif contact_suppressed(p_tenant, r.phone_e164, r.email, r.domain, r.name_key, r.city_key) then
        v_suppressed := v_suppressed + 1;
      else
        insert into prospects (tenant_id, import_id, name, website, phone_e164, email, industry, trade, address, city, region, country, name_key, city_key, domain)
          values (p_tenant, v_import, r.name, r.website, r.phone_e164, r.email, r.industry, r.trade, r.address, r.city, r.region, r.country, r.name_key, r.city_key, r.domain);
        v_created := v_created + 1;
      end if;
    end loop;
    if p_dry or v_created = 0 then
      raise exception using errcode = 'MTK01';
    end if;
    update imports set created_count = v_created, duplicate_count = v_dupe_count where id = v_import;
  exception when sqlstate 'MTK01' then
    v_import := null;
  end;
  return jsonb_build_object('importId', v_import, 'created', v_created, 'duplicates', v_dupe_count, 'suppressed', v_suppressed, 'duplicateRows', v_dupes);
end $$;

-- As in 0002, but cancelled checks no longer use up the month.
create or replace function enqueue_audits(p_tenant uuid, p_member uuid, p_ids jsonb, p_limit int) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_used int;
  v_queued int := 0;
  v_over int := 0;
  v_audit uuid;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('audits:' || p_tenant::text, 0));
  select count(*) into v_used from audits where tenant_id = p_tenant and status <> 'cancelled' and created_at >= date_trunc('month', now());
  for v_id in
    select p.id from prospects p join jsonb_array_elements_text(p_ids) i on p.id = i.value::uuid where p.tenant_id = p_tenant
  loop
    if exists (select 1 from audits where prospect_id = v_id and status = 'queued') then continue; end if;
    if v_used + v_queued >= p_limit then v_over := v_over + 1; continue; end if;
    insert into audits (tenant_id, prospect_id, requested_by) values (p_tenant, v_id, p_member) returning id into v_audit;
    insert into jobs (tenant_id, kind, target_id) values (p_tenant, 'audit', v_audit);
    v_queued := v_queued + 1;
  end loop;
  return jsonb_build_object('queued', v_queued, 'overLimit', v_over, 'left', greatest(p_limit - v_used - v_queued, 0));
end $$;

-- Queues checks as one run. Its audits are the ones made in this transaction (same now()).
create function start_check_run(p_tenant uuid, p_member uuid, p_ids jsonb, p_limit int, p_label text) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_result jsonb;
  v_run uuid;
begin
  v_result := enqueue_audits(p_tenant, p_member, p_ids, p_limit);
  if (v_result->>'queued')::int = 0 then return v_result; end if;
  insert into runs (tenant_id, kind, label, created_by) values (p_tenant, 'check', p_label, p_member) returning id into v_run;
  update audits set run_id = v_run
    where tenant_id = p_tenant and status = 'queued' and run_id is null and created_at = now();
  return v_result || jsonb_build_object('runId', v_run);
end $$;

-- Stops what has not started. Finished checks stay; one already being looked at is thrown away.
create function cancel_run(p_tenant uuid, p_run uuid) returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  v_kind text;
begin
  update runs set cancelled_at = now(), ended_at = now()
    where tenant_id = p_tenant and id = p_run and cancelled_at is null and ended_at is null
      and (kind = 'search' or exists (select 1 from audits where run_id = p_run and status = 'queued'))
    returning kind into v_kind;
  if v_kind is null then return false; end if;
  delete from jobs where tenant_id = p_tenant and status = 'pending'
    and (target_id = p_run or target_id in (select id from audits where run_id = p_run and status = 'queued'));
  update audits set status = 'cancelled', finished_at = now() where tenant_id = p_tenant and run_id = p_run and status = 'queued';
  return true;
end $$;

create function list_runs(p_tenant uuid, p_limit int) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]') from (
    select r.id, r.kind, r.label, r.params, r.state, r.found, r.added, r.duplicates, r.message, r.created_at, r.cancelled_at,
      coalesce(r.ended_at, a.last_finished) as ended_at, m.name as by_name,
      coalesce(a.total, 0) as total, coalesce(a.done, 0) as done, coalesce(a.unclear, 0) as unclear,
      coalesce(a.failed, 0) as failed, coalesce(a.waiting, 0) as waiting, coalesce(a.cancelled, 0) as cancelled
    from runs r
    left join members m on m.id = r.created_by
    left join lateral (
      select count(*)::int total, count(*) filter (where status = 'done')::int done,
        count(*) filter (where status = 'done' and outcome in ('unknown','not_allowed'))::int unclear,
        count(*) filter (where status = 'failed')::int failed, count(*) filter (where status = 'queued')::int waiting,
        count(*) filter (where status = 'cancelled')::int cancelled, max(finished_at) as last_finished
      from audits where run_id = r.id
    ) a on r.kind = 'check'
    where r.tenant_id = p_tenant
    order by r.created_at desc limit least(greatest(p_limit, 1), 100)
  ) x
$$;

-- As in 0002, and work whose switch is off waits without using up its tries.
create or replace function claim_jobs(p_limit int) returns setof jobs language sql set search_path = public, pg_temp as $$
  update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
  where id in (
    select j.id from jobs j
    where ((j.status = 'pending' and j.run_at <= now())
       or (j.status = 'running' and j.locked_at < now() - interval '5 minutes'))
      and not exists (select 1 from platform_switches s where s.paused
        and s.name = case j.kind when 'audit' then 'checks' when 'delivery' then 'crm' else 'search' end)
    order by (select count(*) from jobs r where r.tenant_id = j.tenant_id and r.status = 'running'), j.run_at, j.id
    limit least(greatest(p_limit, 1), 20)
    for update skip locked
  )
  returning *
$$;

-- Folds one prospect into another of the same company: history moves over, gaps are filled, and a
-- request not to be contacted on either one holds for the result.
create function merge_prospects(p_tenant uuid, p_keep uuid, p_drop uuid) returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  k prospects%rowtype;
  d prospects%rowtype;
  v_blocked boolean;
  v_take_check boolean;
begin
  if p_keep = p_drop then return false; end if;
  perform 1 from prospects where tenant_id = p_tenant and id in (p_keep, p_drop) order by id for update;
  select * into k from prospects where tenant_id = p_tenant and id = p_keep;
  select * into d from prospects where tenant_id = p_tenant and id = p_drop;
  if k.id is null or d.id is null then return false; end if;
  v_blocked := is_suppressed(p_tenant, p_keep) or is_suppressed(p_tenant, p_drop);
  -- Details from a list with an end date must not live on in a record that has none.
  if d.import_id is distinct from k.import_id and exists (select 1 from imports where id = d.import_id and rights_until is not null) then
    d.website := null; d.domain := null; d.phone_e164 := null; d.email := null; d.address := null; d.audit_id := null;
  end if;
  -- A check only counts for the website it looked at.
  v_take_check := d.audit_id is not null and ((k.website is null and d.website is not null) or (k.audit_id is null and k.website is not distinct from d.website));

  delete from jobs where tenant_id = p_tenant and kind = 'audit' and status = 'pending' and target_id in (select id from audits where prospect_id = p_drop and status = 'queued');
  update audits set status = 'cancelled', finished_at = now() where prospect_id = p_drop and status = 'queued';
  update audits set prospect_id = p_keep where prospect_id = p_drop;
  update reviews set prospect_id = p_keep where prospect_id = p_drop;
  update notes set prospect_id = p_keep where prospect_id = p_drop;
  update tasks set prospect_id = p_keep where prospect_id = p_drop;
  update drafts set prospect_id = p_keep where prospect_id = p_drop;
  update proposals set prospect_id = p_keep where prospect_id = p_drop;
  update concepts set prospect_id = p_keep where prospect_id = p_drop;
  update crm_events set prospect_id = p_keep where prospect_id = p_drop;
  update deliveries x set prospect_id = p_keep where prospect_id = p_drop
    and not exists (select 1 from deliveries y where y.prospect_id = p_keep and y.connection_id = x.connection_id);
  update prospects set
    website = coalesce(k.website, d.website), domain = case when k.website is null then d.domain else k.domain end,
    phone_e164 = coalesce(k.phone_e164, d.phone_e164), email = coalesce(k.email, d.email),
    industry = coalesce(k.industry, d.industry), trade = coalesce(k.trade, d.trade), address = coalesce(k.address, d.address),
    city = coalesce(k.city, d.city), city_key = case when k.city_key = '' then d.city_key else k.city_key end,
    region = coalesce(k.region, d.region), country = coalesce(k.country, d.country), assigned_to = coalesce(k.assigned_to, d.assigned_to),
    tags = (select coalesce(jsonb_agg(distinct t), '[]') from jsonb_array_elements(k.tags || d.tags) t),
    crm_stage = coalesce(k.crm_stage, d.crm_stage), crm_stage_at = case when k.crm_stage is null then d.crm_stage_at else k.crm_stage_at end,
    outcome = case when k.outcome = 'none' then d.outcome else k.outcome end, outcome_at = case when k.outcome = 'none' then d.outcome_at else k.outcome_at end,
    status = case when v_blocked then 'rejected' when k.status in ('new','researching') then d.status else k.status end,
    audit_id = case when v_take_check then d.audit_id when k.website is null and d.website is not null then null else k.audit_id end,
    audited_at = case when v_take_check then d.audited_at when k.website is null and d.website is not null then null else k.audited_at end,
    opportunity = case when v_take_check then d.opportunity when k.website is null and d.website is not null then null else k.opportunity end,
    confidence = case when v_take_check then d.confidence when k.website is null and d.website is not null then null else k.confidence end,
    score_detail = case when v_take_check then d.score_detail when k.website is null and d.website is not null then null else k.score_detail end,
    updated_at = now()
  where id = p_keep;
  delete from prospects where id = p_drop;
  if v_blocked then perform suppress_prospect(p_tenant, p_keep); end if;
  return true;
end $$;

-- Records one CRM event once, and moves the copied stage forward in time only.
create function record_crm_event(p_tenant uuid, p_connection uuid, p_prospect uuid, p_event text, p_stage text, p_outcome text, p_at timestamptz) returns text
language plpgsql set search_path = public, pg_temp as $$
begin
  -- Only a prospect this CRM was sent.
  if not exists (select 1 from deliveries where tenant_id = p_tenant and connection_id = p_connection and prospect_id = p_prospect and status = 'sent') then return 'unknown'; end if;
  insert into crm_events (tenant_id, connection_id, prospect_id, event_id, stage, occurred_at)
    values (p_tenant, p_connection, p_prospect, p_event, p_stage, p_at) on conflict do nothing;
  if not found then return 'repeat'; end if;
  update prospects set crm_stage = p_stage, crm_stage_at = p_at, outcome = p_outcome, outcome_at = p_at, updated_at = now()
    where tenant_id = p_tenant and id = p_prospect and (crm_stage_at is null or crm_stage_at < p_at);
  return 'saved';
end $$;

-- Everything on the overview in one read. Weeks start on Monday, in UTC.
create function overview(p_tenant uuid, p_days int) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with since as (select now() - make_interval(days => least(greatest(p_days, 1), 366)) as at),
  latest as (select distinct on (prospect_id) prospect_id, decision, created_at from reviews where tenant_id = p_tenant order by prospect_id, created_at desc)
  select jsonb_build_object(
    'total', (select count(*) from prospects where tenant_id = p_tenant),
    'added', (select count(*) from prospects, since where tenant_id = p_tenant and created_at >= since.at),
    'checked', (select count(distinct prospect_id) from audits, since where tenant_id = p_tenant and status = 'done' and finished_at >= since.at),
    'reviewed', (select count(*) from latest, since where created_at >= since.at),
    'accepted', (select count(*) from latest, since where decision = 'accept' and created_at >= since.at),
    'aiMicros', (select coalesce(sum(cost_micros), 0) from ai_runs, since where tenant_id = p_tenant and created_at >= since.at),
    'aiMonthMicros', (select coalesce(sum(cost_micros), 0) from ai_runs where tenant_id = p_tenant and created_at >= date_trunc('month', now())),
    'checksMonth', (select count(*) from audits where tenant_id = p_tenant and status <> 'cancelled' and created_at >= date_trunc('month', now())),
    'toReview', (select count(*) from prospects where tenant_id = p_tenant and audited_at is not null and status in ('new','researching','review')),
    'unchecked', (select count(*) from prospects where tenant_id = p_tenant and audited_at is null and status <> 'rejected'),
    'proposalsWaiting', (select count(*) from proposals where tenant_id = p_tenant and state = 'review'),
    'sendsFailed', (select count(*) from deliveries where tenant_id = p_tenant and status = 'failed'),
    'offers', (select count(*) from offers where tenant_id = p_tenant),
    'weeks', (select jsonb_agg(jsonb_build_object('start', w::date,
        'added', (select count(*) from prospects where tenant_id = p_tenant and created_at >= w and created_at < w + interval '7 days'),
        'accepted', (select count(*) from latest where decision = 'accept' and created_at >= w and created_at < w + interval '7 days')) order by w)
      from generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w)
  )
$$;

create function platform_health() returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'queue', (select jsonb_build_object('waiting', count(*) filter (where status = 'pending'), 'running', count(*) filter (where status = 'running'),
        'stuck', count(*) filter (where status = 'running' and locked_at < now() - interval '10 minutes'),
        'oldestWaitingMinutes', coalesce(round(extract(epoch from now() - min(run_at) filter (where status = 'pending' and run_at <= now())) / 60), 0)) from jobs),
    'last24h', (select jsonb_build_object('done', count(*) filter (where status = 'done'), 'failed', count(*) filter (where status = 'failed')) from jobs where run_at >= now() - interval '1 day'),
    'errors24h', (select coalesce(jsonb_object_agg(source, n), '{}') from (select source, count(*) n from error_log where at >= now() - interval '1 day' group by source) e),
    'aiMonthUsd', (select round(coalesce(sum(cost_micros), 0) / 1000000.0, 2) from ai_runs where created_at >= date_trunc('month', now())),
    'switches', (select jsonb_agg(jsonb_build_object('name', name, 'paused', paused, 'reason', reason) order by name) from platform_switches),
    -- Totals only. Staff do not see a company's prospects here.
    'companies', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name,
        'prospects', (select count(*) from prospects where tenant_id = t.id),
        'checksMonth', (select count(*) from audits where tenant_id = t.id and status <> 'cancelled' and created_at >= date_trunc('month', now())),
        'aiMonthUsd', (select round(coalesce(sum(cost_micros), 0) / 1000000.0, 2) from ai_runs where tenant_id = t.id and created_at >= date_trunc('month', now()))) order by t.created_at), '[]') from tenants t)
  )
$$;

-- The tag names in use, for filters and suggestions.
create function tag_names(p_tenant uuid) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(t order by t), '[]') from (select distinct jsonb_array_elements_text(tags) t from prospects where tenant_id = p_tenant) x
$$;

-- One change to many prospects. Tags are added or removed, never replaced as a set.
create function bulk_prospects(p_tenant uuid, p_ids jsonb, p_add_tag text, p_remove_tag text, p_assign boolean, p_assigned_to uuid) returns int
language sql set search_path = public, pg_temp as $$
  with done as (
    update prospects p set
      tags = case when p_add_tag is not null and not p.tags ? p_add_tag and jsonb_array_length(p.tags) < 20 then p.tags || to_jsonb(p_add_tag)
                  when p_remove_tag is not null then p.tags - p_remove_tag else p.tags end,
      assigned_to = case when p_assign then p_assigned_to else p.assigned_to end, updated_at = now()
    where p.tenant_id = p_tenant and p.id in (select value::uuid from jsonb_array_elements_text(p_ids)) returning 1)
  select count(*)::int from done
$$;

do $$
declare
  t text;
  f text;
begin
  foreach t in array array['platform_switches','notes','tasks','saved_views','searches','runs','proposals','crm_events','suppressions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
  foreach f in array array['import_prospects(uuid, uuid, text, text, jsonb, boolean, date)','contact_hash(uuid, text, text)','suppress_prospect(uuid, uuid)','contact_suppressed(uuid, text, text, text, text, text)','is_suppressed(uuid, uuid)',
    'review_suppresses()','start_check_run(uuid, uuid, jsonb, int, text)','cancel_run(uuid, uuid)','list_runs(uuid, int)','merge_prospects(uuid, uuid, uuid)',
    'record_crm_event(uuid, uuid, uuid, text, text, text, timestamptz)','overview(uuid, int)','platform_health()','tag_names(uuid)','bulk_prospects(uuid, jsonb, text, text, boolean, uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
