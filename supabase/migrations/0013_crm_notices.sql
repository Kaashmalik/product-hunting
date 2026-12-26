-- The MTK CRM and this app tell each other who asked not to be contacted.

-- Marks still to be told to a CRM. Holds who it is about only until the CRM has it: the CRM keeps
-- hashes, and ours are salted per company, so it cannot compare them. No link to the prospect,
-- because the mark must arrive even when the prospect is deleted first.
create table crm_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  connection_id uuid not null,
  prospect_id uuid not null,
  business jsonb,
  -- Goes up when it has to be told again, so a send that was under way cannot settle the newer one.
  version int not null default 0,
  attempts int not null default 0,
  next_try_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (tenant_id, connection_id, prospect_id),
  check ((sent_at is null) = (business is not null)),
  foreign key (tenant_id, connection_id) references connections (tenant_id, id) on delete cascade
);
create index crm_notices_waiting on crm_notices (next_try_at) where sent_at is null;
alter table crm_notices enable row level security;
revoke all on crm_notices from public, anon, authenticated;
grant select, insert, update, delete on crm_notices to service_role;

create function queue_crm_notices(p_tenant uuid, p_connection uuid, p_ids jsonb) returns void language sql set search_path = public, pg_temp as $$
  insert into crm_notices (tenant_id, connection_id, prospect_id, business)
  select p_tenant, c.id, p.id, jsonb_build_object('name', p.name, 'phone', p.phone_e164, 'email', p.email, 'website', p.website, 'city', p.city, 'region', p.region, 'country', p.country, 'industry', p.industry)
  from connections c join prospects p on p.tenant_id = c.tenant_id
  where c.tenant_id = p_tenant and c.kind = 'mtk_crm' and (p_connection is null or c.id = p_connection)
    and p.id in (select value::uuid from jsonb_array_elements_text(p_ids))
    -- Not back to the CRM that just told us.
    and c.id::text <> coalesce(current_setting('mtk.from_crm', true), '')
  on conflict (tenant_id, connection_id, prospect_id) do update
    set business = excluded.business, sent_at = null, version = crm_notices.version + 1, attempts = 0, next_try_at = now(), last_error = null
$$;

-- As in 0006, and every MTK CRM of the company is told.
create or replace function suppress_prospect(p_tenant uuid, p_prospect uuid) returns void language sql set search_path = public, pg_temp as $$
  insert into suppressions (tenant_id, channel, value_hash)
  select p_tenant, v.channel, contact_hash(p_tenant, v.channel, v.value)
  from prospects p, lateral (values ('phone', p.phone_e164), ('email', p.email), ('domain', p.domain), ('business', p.name_key || '|' || p.city_key)) v(channel, value)
  where p.tenant_id = p_tenant and p.id = p_prospect and v.value is not null
  on conflict do nothing;

  with closed as (
    update prospects o set status = 'rejected', updated_at = now()
    from prospects p
    where p.tenant_id = p_tenant and p.id = p_prospect and o.tenant_id = p_tenant and o.id <> p.id and o.status <> 'rejected'
      and (o.phone_e164 = p.phone_e164 or lower(o.email) = lower(p.email) or lower(o.domain) = lower(p.domain) or (o.name_key = p.name_key and o.city_key = p.city_key))
    returning o.id
  )
  insert into audit_log (tenant_id, actor, action, target, detail)
  select p_tenant, 'system', 'prospect.rejected', id::text, '{"reason": "no_contact", "same_contact": true}' from closed;

  select queue_crm_notices(p_tenant, null, jsonb_build_array(p_prospect));
$$;

-- A CRM connected later is told about everyone who said no before.
create function connection_notices() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  perform queue_crm_notices(new.tenant_id, new.id, suppressed_ids(new.tenant_id));
  return null;
end $$;
create trigger connections_notices after insert on connections for each row when (new.kind = 'mtk_crm') execute function connection_notices();
select queue_crm_notices(tenant_id, id, suppressed_ids(tenant_id)) from connections where kind = 'mtk_crm';

-- The CRM says a prospect we sent it asked not to be contacted. As permanent as when a person records it.
create function suppress_from_crm(p_tenant uuid, p_connection uuid, p_prospect uuid) returns text
language plpgsql set search_path = public, pg_temp as $$
begin
  if not exists (select 1 from deliveries where tenant_id = p_tenant and connection_id = p_connection and prospect_id = p_prospect) then return 'unknown'; end if;
  if exists (select 1 from reviews where tenant_id = p_tenant and prospect_id = p_prospect and reason = 'no_contact') then return 'repeat'; end if;
  perform set_config('mtk.from_crm', p_connection::text, true);
  -- No score: this is not somebody's judgement of ours.
  insert into reviews (tenant_id, prospect_id, decision, reason, note, country)
    select p_tenant, id, 'reject', 'no_contact', 'Reported by the CRM.', country from prospects where tenant_id = p_tenant and id = p_prospect;
  update prospects set status = 'rejected', updated_at = now() where tenant_id = p_tenant and id = p_prospect;
  insert into audit_log (tenant_id, actor, action, target, detail) values (p_tenant, 'system', 'prospect.rejected', p_prospect::text, '{"reason": "no_contact", "from": "crm"}');
  perform set_config('mtk.from_crm', '', true);
  return 'saved';
end $$;

revoke all on function queue_crm_notices(uuid, uuid, jsonb), connection_notices(), suppress_from_crm(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function queue_crm_notices(uuid, uuid, jsonb), connection_notices(), suppress_from_crm(uuid, uuid, uuid) to service_role;
