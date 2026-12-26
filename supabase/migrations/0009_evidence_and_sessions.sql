-- What a website check may conclude, and how long a sign-in lasts.

-- A failed lookup is kept apart from a website that is gone (see AuditOutcome in src/lib/audit.ts).
alter table audits drop constraint audits_outcome_check;
alter table audits add constraint audits_outcome_check check (outcome in
  ('checked','insecure','bad_certificate','dead','verifying','no_website','lookup_failed','provider_unavailable','not_allowed','unknown'));
-- Every attempt behind the outcome: when, which host, what came back.
alter table audits add column looks jsonb not null default '[]';
-- What an imported list gave as the website when it was not a web address.
alter table prospects add column website_note text check (length(website_note) <= 120);

-- Until now one failed lookup was enough to call a website gone. Those get their second look first.
with open_again as (
  update audits set outcome = 'verifying', note = 'The address was not found once. We look again before we call it gone.'
  where status = 'done' and outcome = 'dead' returning id, tenant_id, prospect_id
), unscored as (
  update prospects p set opportunity = null, confidence = 0, score_detail = null
  from open_again o where p.tenant_id = o.tenant_id and p.id = o.prospect_id and p.audit_id = o.id
  returning o.tenant_id, o.id
)
insert into jobs (tenant_id, kind, target_id) select tenant_id, 'audit', id from unscored;

-- As in 0004, and keeps an unreadable website.
create or replace function import_prospects(p_tenant uuid, p_member uuid, p_kind text, p_source text, p_rows jsonb, p_dry boolean, p_until date default null)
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
        city text, region text, country text, name_key text, city_key text, domain text, website_note text)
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
        insert into prospects (tenant_id, import_id, name, website, phone_e164, email, industry, trade, address, city, region, country, name_key, city_key, domain, website_note)
          values (p_tenant, v_import, r.name, r.website, r.phone_e164, r.email, r.industry, r.trade, r.address, r.city, r.region, r.country, r.name_key, r.city_key, r.domain, r.website_note);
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

-- As in 0004, with the new outcomes that settle nothing.
create or replace function list_runs(p_tenant uuid, p_limit int) returns jsonb language sql stable set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]') from (
    select r.id, r.kind, r.label, r.params, r.state, r.found, r.added, r.duplicates, r.message, r.created_at, r.cancelled_at,
      coalesce(r.ended_at, a.last_finished) as ended_at, m.name as by_name,
      coalesce(a.total, 0) as total, coalesce(a.done, 0) as done, coalesce(a.unclear, 0) as unclear,
      coalesce(a.failed, 0) as failed, coalesce(a.waiting, 0) as waiting, coalesce(a.cancelled, 0) as cancelled
    from runs r
    left join members m on m.id = r.created_by
    left join lateral (
      select count(*)::int total, count(*) filter (where status = 'done')::int done,
        count(*) filter (where status = 'done' and outcome in ('unknown','not_allowed','lookup_failed','provider_unavailable','verifying'))::int unclear,
        count(*) filter (where status = 'failed')::int failed, count(*) filter (where status = 'queued')::int waiting,
        count(*) filter (where status = 'cancelled')::int cancelled, max(finished_at) as last_finished
      from audits where run_id = r.id
    ) a on r.kind = 'check'
    where r.tenant_id = p_tenant
    order by r.created_at desc limit least(greatest(p_limit, 1), 100)
  ) x
$$;

-- Keeps what a check found: the check, the score it gives and a planned second look, all or nothing.
-- False when the check was cancelled, merged away or finished by someone else meanwhile.
create function finish_audit(p_tenant uuid, p_audit uuid, p_prospect uuid, p_was text, p_result jsonb, p_score jsonb, p_look_again timestamptz)
returns boolean language plpgsql set search_path = public, pg_temp as $$
begin
  update audits set status = 'done', outcome = p_result->>'outcome', final_url = p_result->>'final_url', note = p_result->>'note',
    findings = p_result->'findings', pages = p_result->'pages', looks = looks || (p_result->'looks'), finished_at = now()
    where tenant_id = p_tenant and id = p_audit and prospect_id = p_prospect
      and ((p_was = 'queued' and status = 'queued') or (p_was = 'verifying' and status = 'done' and outcome = 'verifying'));
  if not found then return false; end if;
  update prospects set audit_id = p_audit, audited_at = now(), opportunity = (p_score->>'opportunity')::int, confidence = (p_score->>'confidence')::int, score_detail = p_score->'detail'
    where tenant_id = p_tenant and id = p_prospect;
  if p_look_again is not null then
    insert into jobs (tenant_id, kind, target_id, run_at) values (p_tenant, 'audit', p_audit, p_look_again);
  end if;
  return true;
end $$;
revoke all on function finish_audit(uuid, uuid, uuid, text, jsonb, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function finish_audit(uuid, uuid, uuid, text, jsonb, jsonb, timestamptz) to service_role;

-- When a session was last used, and on what kind of device. No network address is kept.
alter table sessions add column last_seen_at timestamptz not null default now();
alter table sessions add column device text not null default 'Unknown device';
