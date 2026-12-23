-- MTK Prospect AI: companies (tenants), people, sign-in, prospects and imports.
-- Account tables are adapted from MTK Tijarat 0001-0003.
-- Every business row carries tenant_id. RLS is on with no policies: only the server key
-- reads or writes, and every server query filters by the tenant in the signed-in session.

create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  country text not null default 'US',
  timezone text not null default 'America/New_York',
  -- Plans, limits and prices come after the pilot.
  plan_status text not null default 'pilot' check (plan_status in ('pilot','active','past_due','cancelled')),
  created_at timestamptz not null default now()
);

create table members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  email text not null,
  name text not null,
  role text not null check (role in ('owner','admin','member','viewer')),
  password_hash text,
  totp_secret_enc text,
  active boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
-- One company per email for now.
create unique index members_email_unique on members (lower(email));

create table sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,          -- sha256 of the cookie value; the value itself is never stored
  tenant_id uuid not null references tenants(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  totp_required boolean not null default false,
  totp_ok boolean not null default false,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index sessions_member on sessions (member_id);

create table invites (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin','member','viewer')),
  token_hash text not null unique,
  invited_by uuid references members(id) on delete set null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- Where each batch of prospects came from, and who confirmed we may keep it.
create table imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  source_kind text not null check (source_kind in ('own_list','licensed','openstreetmap')),
  source_name text not null check (char_length(source_name) between 2 and 120),
  rights_confirmed_by uuid references members(id) on delete set null,
  rights_confirmed_at timestamptz not null default now(),
  created_count int not null default 0,
  duplicate_count int not null default 0,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table prospects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  import_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  website text check (char_length(website) <= 300),
  phone_e164 text,
  email text,
  industry text,
  trade text,   -- id from src/lib/markets.ts
  address text,
  city text,
  region text,
  country text,
  status text not null default 'new' check (status in ('new','researching','review','qualified','rejected')),
  -- Matching keys, worked out once in src/lib/prospect-import.ts.
  name_key text not null,
  city_key text not null default '',
  domain text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  -- Composite, so a prospect can never point at another company's import.
  foreign key (tenant_id, import_id) references imports (tenant_id, id)
);
create index prospects_list on prospects (tenant_id, created_at desc, id);
create index prospects_phone on prospects (phone_e164);
create index prospects_domain on prospects (domain);
create index prospects_name on prospects (name_key);

create table audit_log (
  id bigserial primary key,
  tenant_id uuid references tenants(id) on delete cascade,
  actor text not null,
  action text not null,
  target text,
  detail jsonb,
  at timestamptz not null default now()
);
create index audit_tenant on audit_log (tenant_id, at desc);

create table rate_limits (
  key text primary key,
  count int not null,
  reset_at timestamptz not null
);

create table error_log (
  id bigserial primary key,
  tenant_id uuid references tenants(id) on delete cascade,
  source text not null,
  message text not null,
  at timestamptz not null default now()
);
create index error_log_at on error_log (at desc);

create function rate_limit_hit(p_key text, p_window_seconds int, p_max int) returns boolean
language plpgsql set search_path = public, pg_temp as $$
declare c int;
begin
  insert into rate_limits as r (key, count, reset_at)
    values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    count = case when r.reset_at < now() then 1 else r.count + 1 end,
    reset_at = case when r.reset_at < now() then now() + make_interval(secs => p_window_seconds) else r.reset_at end
  returning count into c;
  return c > p_max;
end $$;

-- Saves a parsed file in one transaction and skips businesses the company already has.
-- p_dry runs exactly the same steps and then undoes them, so the preview cannot disagree
-- with the import. One import per company runs at a time.
--
-- The same business means: same phone or same website, unless both rows name different
-- cities (branches of one franchise stay separate); or same name and city, unless the
-- phone or website says otherwise.
create function import_prospects(p_tenant uuid, p_member uuid, p_kind text, p_source text, p_rows jsonb, p_dry boolean)
returns jsonb language plpgsql set search_path = public, pg_temp set enable_seqscan = off as $$
declare
  v_import uuid;
  v_created int := 0;
  v_dupes jsonb := '[]';
  v_dupe_count int := 0;
  v_match text;
  r record;
begin
  perform pg_advisory_xact_lock(hashtextextended('import:' || p_tenant::text, 0));
  begin
    insert into imports (tenant_id, source_kind, source_name, rights_confirmed_by)
      values (p_tenant, p_kind, p_source, p_member) returning id into v_import;
    for r in
      select * from jsonb_to_recordset(p_rows) as x(
        line int, name text, website text, phone_e164 text, email text, industry text, trade text, address text,
        city text, region text, country text, name_key text, city_key text, domain text)
      order by line
    loop
      -- One lookup per key, each on its own index. `is not distinct from` cannot use an index, on
      -- purpose: with `=`, a new table without statistics makes Postgres pick an index on the company
      -- alone and read every row it has, for every row imported.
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
      else
        insert into prospects (tenant_id, import_id, name, website, phone_e164, email, industry, trade, address, city, region, country, name_key, city_key, domain)
          values (p_tenant, v_import, r.name, r.website, r.phone_e164, r.email, r.industry, r.trade, r.address, r.city, r.region, r.country, r.name_key, r.city_key, r.domain);
        v_created := v_created + 1;
      end if;
    end loop;
    -- Nothing new: keep no empty import either.
    if p_dry or v_created = 0 then
      raise exception using errcode = 'MTK01';
    end if;
    update imports set created_count = v_created, duplicate_count = v_dupe_count where id = v_import;
  exception when sqlstate 'MTK01' then
    v_import := null;
  end;
  return jsonb_build_object('importId', v_import, 'created', v_created, 'duplicates', v_dupe_count, 'duplicateRows', v_dupes);
end $$;

-- Lock down: RLS on, no policies, and only the server role may use tables and functions.
do $$
declare t text;
begin
  foreach t in array array['tenants','members','sessions','invites','imports','prospects','audit_log','rate_limits','error_log'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public, anon, authenticated', t);
  end loop;
end $$;
revoke all on function rate_limit_hit(text, int, int) from public, anon, authenticated;
revoke all on function import_prospects(uuid, uuid, text, text, jsonb, boolean) from public, anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function rate_limit_hit(text, int, int) to service_role;
grant execute on function import_prospects(uuid, uuid, text, text, jsonb, boolean) to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
