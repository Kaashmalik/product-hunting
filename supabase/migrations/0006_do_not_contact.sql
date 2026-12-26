-- People who asked not to be contacted stay out of every list, export and action.

-- Which of these prospects (or of all, when null) are on the company's do-not-contact list.
create function suppressed_ids(p_tenant uuid, p_ids jsonb default null) returns jsonb language sql stable set search_path = public, pg_temp as $$
  with contact as materialized (
    select p.id, v.channel, contact_hash(p_tenant, v.channel, v.value) as value_hash
    from prospects p, lateral (values ('phone', p.phone_e164), ('email', p.email), ('domain', p.domain), ('business', p.name_key || '|' || p.city_key)) v(channel, value)
    where p.tenant_id = p_tenant and v.value is not null
      and (p_ids is null or p.id in (select value::uuid from jsonb_array_elements_text(p_ids)))
      and exists (select 1 from suppressions where tenant_id = p_tenant)
  )
  select coalesce(jsonb_agg(x.id), '[]') from (
    select c.id from contact c join suppressions s on s.tenant_id = p_tenant and s.channel = c.channel and s.value_hash = c.value_hash
    union
    select r.prospect_id from reviews r where r.tenant_id = p_tenant and r.reason = 'no_contact'
      and (p_ids is null or r.prospect_id in (select value::uuid from jsonb_array_elements_text(p_ids)))
  ) x
$$;

-- Everything that reaches out (sends, drafts, proposals, concept pages, the review queue) already
-- leaves rejected prospects alone. Keeping these rejected in the database covers all of it, and
-- anything added later. Updates only: import_prospects, the one way in, leaves these people out
-- itself, and asking twice made large imports several times slower.
create function keep_suppressed_rejected() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status <> 'rejected' and (
    contact_suppressed(new.tenant_id, new.phone_e164, new.email, new.domain, new.name_key, new.city_key)
    or exists (select 1 from reviews where tenant_id = new.tenant_id and prospect_id = new.id and reason = 'no_contact')
  ) then
    new.status := 'rejected';
  end if;
  return new;
end $$;
create trigger prospects_suppressed before update of status, phone_e164, email, domain, name_key, city_key on prospects
  for each row execute function keep_suppressed_rejected();

-- As in 0004, and other records of the same business are closed at the same moment.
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
$$;

update prospects p set status = 'rejected', updated_at = now()
  where p.status <> 'rejected' and p.id in (select value::uuid from tenants t, jsonb_array_elements_text(suppressed_ids(t.id)));

-- As in 0004, and prospects on the do-not-contact list are not checked: a check only prepares an offer.
create or replace function enqueue_audits(p_tenant uuid, p_member uuid, p_ids jsonb, p_limit int) returns jsonb
language plpgsql set search_path = public, pg_temp as $$
declare
  v_used int;
  v_queued int := 0;
  v_over int := 0;
  v_suppressed int := 0;
  v_audit uuid;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('audits:' || p_tenant::text, 0));
  select count(*) into v_used from audits where tenant_id = p_tenant and status <> 'cancelled' and created_at >= date_trunc('month', now());
  for v_id in
    select p.id from prospects p join jsonb_array_elements_text(p_ids) i on p.id = i.value::uuid where p.tenant_id = p_tenant
  loop
    if is_suppressed(p_tenant, v_id) then v_suppressed := v_suppressed + 1; continue; end if;
    if exists (select 1 from audits where prospect_id = v_id and status = 'queued') then continue; end if;
    if v_used + v_queued >= p_limit then v_over := v_over + 1; continue; end if;
    insert into audits (tenant_id, prospect_id, requested_by) values (p_tenant, v_id, p_member) returning id into v_audit;
    insert into jobs (tenant_id, kind, target_id) values (p_tenant, 'audit', v_audit);
    v_queued := v_queued + 1;
  end loop;
  return jsonb_build_object('queued', v_queued, 'overLimit', v_over, 'suppressed', v_suppressed, 'left', greatest(p_limit - v_used - v_queued, 0));
end $$;

revoke all on function suppressed_ids(uuid, jsonb), keep_suppressed_rejected() from public, anon, authenticated;
grant execute on function suppressed_ids(uuid, jsonb), keep_suppressed_rejected() to service_role;
