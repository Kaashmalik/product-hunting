-- Website checks and scores, review, CRM delivery, AI drafts, concept pages and billing.

alter table tenants
  add column plan text not null default 'pilot' check (plan in ('pilot','starter','growth','agency')),
  add column active_since date,
  -- Who the drafts are from.
  add column sender_name text,
  add column sender_about text,
  add column sender_address text,
  -- AI spend caps in US cents. The plan also limits the number of drafts.
  add column ai_daily_cents int not null default 300 check (ai_daily_cents between 0 and 100000),
  add column ai_monthly_cents int not null default 2500 check (ai_monthly_cents between 0 and 1000000);

-- An invite with member_id is a password reset for that member.
alter table invites add column member_id uuid references members(id) on delete cascade;
alter table invites drop constraint invites_role_check;
alter table invites add constraint invites_role_check check (role in ('admin','member','viewer') or (role = 'owner' and member_id is not null));

alter table prospects
  add column opportunity int check (opportunity between 0 and 100),
  add column confidence int check (confidence between 0 and 100),
  add column score_detail jsonb,
  add column audit_id uuid,
  add column audited_at timestamptz,
  add column outcome text not null default 'none' check (outcome in ('none','contacted','replied','meeting','won','lost')),
  add column outcome_at timestamptz;
create index prospects_score on prospects (tenant_id, opportunity desc nulls last, id);

-- What the company sells. Drafts may only offer something from this list.
create table offers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 120),
  description text not null check (char_length(description) between 5 and 800),
  url text,
  trades jsonb not null default '[]',      -- trade ids from src/lib/markets.ts; empty means any
  countries jsonb not null default '[]',   -- country codes; empty means any
  created_at timestamptz not null default now()
);
create index offers_tenant on offers (tenant_id);

create table jobs (
  id bigserial primary key,
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null check (kind in ('audit','delivery')),
  target_id uuid not null,
  status text not null default 'pending' check (status in ('pending','running','done','failed')),
  attempts int not null default 0,
  run_at timestamptz not null default now(),
  locked_at timestamptz,
  last_error text
);
create index jobs_due on jobs (run_at) where status in ('pending','running');
create index jobs_tenant on jobs (tenant_id, status);

create table audits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  requested_by uuid references members(id) on delete set null,
  status text not null default 'queued' check (status in ('queued','done','failed')),
  -- What happened when we looked. 'unknown' and 'not_allowed' are never held against the business.
  outcome text check (outcome in ('checked','no_website','dead','insecure','bad_certificate','not_allowed','unknown')),
  final_url text,
  note text,
  findings jsonb not null default '[]',
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);
create unique index audits_one_open on audits (prospect_id) where status = 'queued';
create index audits_month on audits (tenant_id, created_at);
create index audits_prospect on audits (prospect_id, created_at desc);

create table reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  member_id uuid references members(id) on delete set null,
  decision text not null check (decision in ('accept','reject')),
  reason text not null,
  note text,
  -- The score the reviewer was judging, so later rescoring cannot change history.
  opportunity int,
  country text,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);
create index reviews_tenant on reviews (tenant_id, created_at desc);

create table connections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null check (kind in ('mtk_crm','webhook')),
  name text not null check (char_length(name) between 2 and 80),
  url text not null,
  secret_enc text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

-- One row per prospect and connection; its id is the idempotency key, so a retry never creates a second lead.
create table deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null,
  prospect_id uuid not null,
  status text not null default 'pending' check (status in ('pending','sent','failed')),
  payload jsonb not null,
  message text,
  sent_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (tenant_id, connection_id, prospect_id),
  foreign key (tenant_id, connection_id) references connections (tenant_id, id) on delete cascade,
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);

-- Every paid AI call: the most it could cost is reserved first, then replaced by the real cost.
create table ai_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid,
  member_id uuid references members(id) on delete set null,
  model text not null,
  status text not null default 'reserved' check (status in ('reserved','done','failed')),
  cost_micros bigint not null check (cost_micros >= 0),   -- millionths of a US dollar
  input_tokens int,
  output_tokens int,
  created_at timestamptz not null default now()
);
create index ai_runs_tenant on ai_runs (tenant_id, created_at);
create index ai_runs_at on ai_runs (created_at);

create table drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  ai_run_id uuid references ai_runs(id) on delete set null,
  created_by uuid references members(id) on delete set null,
  content jsonb not null,
  evidence jsonb not null,   -- the findings the draft was allowed to cite
  created_at timestamptz not null default now(),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);
create index drafts_prospect on drafts (prospect_id, created_at desc);

create table concepts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  prospect_id uuid not null,
  token_hash text not null unique,
  token_enc text not null,   -- so the team can copy the link again
  content jsonb not null,
  views int not null default 0,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, prospect_id) references prospects (tenant_id, id) on delete cascade
);
create index concepts_prospect on concepts (prospect_id, created_at desc);

create table invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  number text not null unique,
  period_start date not null,
  period_end date not null,
  currency text not null check (currency in ('PKR','USD')),
  lines jsonb not null,
  total bigint not null,     -- minor units
  status text not null default 'open' check (status in ('open','paid','void')),
  reference text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, period_start)
);

-- Hands out due jobs. Companies with the fewest running jobs go first, so one large batch cannot
-- hold up everyone else. A job whose worker died is picked up again after 5 minutes.
create function claim_jobs(p_limit int) returns setof jobs language sql set search_path = public, pg_temp as $$
  update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
  where id in (
    select j.id from jobs j
    where (j.status = 'pending' and j.run_at <= now())
       or (j.status = 'running' and j.locked_at < now() - interval '5 minutes')
    order by (select count(*) from jobs r where r.tenant_id = j.tenant_id and r.status = 'running'), j.run_at, j.id
    limit least(greatest(p_limit, 1), 20)
    for update skip locked
  )
  returning *
$$;

-- Queues website checks up to the plan's monthly limit. A prospect already queued is not queued twice.
create function enqueue_audits(p_tenant uuid, p_member uuid, p_ids jsonb, p_limit int) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_used int;
  v_queued int := 0;
  v_over int := 0;
  v_audit uuid;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('audits:' || p_tenant::text, 0));
  select count(*) into v_used from audits where tenant_id = p_tenant and created_at >= date_trunc('month', now());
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

-- Reserves the most one AI call can cost, or says which cap stops it. One at a time for the whole
-- platform, so calls made at the same moment cannot pass a cap together.
create function reserve_ai(p_tenant uuid, p_member uuid, p_prospect uuid, p_model text, p_micros bigint, p_run_limit int, p_platform_micros bigint)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  v_day bigint;
  v_month bigint;
  v_runs int;
  v_platform bigint;
  t tenants%rowtype;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('ai-spend', 0));
  select * into t from tenants where id = p_tenant;
  select coalesce(sum(cost_micros) filter (where created_at >= date_trunc('day', now())), 0), coalesce(sum(cost_micros), 0),
         count(*) filter (where status <> 'failed')
    into v_day, v_month, v_runs
    from ai_runs where tenant_id = p_tenant and created_at >= date_trunc('month', now());
  select coalesce(sum(cost_micros), 0) into v_platform from ai_runs where created_at >= date_trunc('month', now());
  if v_runs >= p_run_limit then return jsonb_build_object('blocked', 'plan'); end if;
  if v_day + p_micros > t.ai_daily_cents::bigint * 10000 then return jsonb_build_object('blocked', 'daily'); end if;
  if v_month + p_micros > t.ai_monthly_cents::bigint * 10000 then return jsonb_build_object('blocked', 'monthly'); end if;
  if v_platform + p_micros > p_platform_micros then return jsonb_build_object('blocked', 'platform'); end if;
  insert into ai_runs (tenant_id, prospect_id, member_id, model, cost_micros)
    values (p_tenant, p_prospect, p_member, p_model, p_micros) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- A live concept page by link token, counting the visit. Nothing when expired, withdrawn or rejected.
create function open_concept(p_hash text) returns jsonb language sql set search_path = public, pg_temp as $$
  update concepts c set views = views + 1
  from prospects p, tenants t
  where c.token_hash = p_hash and c.revoked_at is null and c.expires_at > now()
    and p.id = c.prospect_id and p.status <> 'rejected'
    and t.id = c.tenant_id and t.plan_status <> 'cancelled'
  returning jsonb_build_object('content', c.content, 'business', p.name, 'phone', p.phone_e164, 'city', p.city, 'by', t.name, 'expiresAt', c.expires_at)
$$;

do $$
declare t text;
begin
  foreach t in array array['offers','jobs','audits','reviews','connections','deliveries','ai_runs','drafts','concepts','invoices'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on %I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;
revoke all on function claim_jobs(int), enqueue_audits(uuid, uuid, jsonb, int), reserve_ai(uuid, uuid, uuid, text, bigint, int, bigint), open_concept(text) from public, anon, authenticated;
grant execute on function claim_jobs(int), enqueue_audits(uuid, uuid, jsonb, int), reserve_ai(uuid, uuid, uuid, text, bigint, int, bigint), open_concept(text) to service_role;
