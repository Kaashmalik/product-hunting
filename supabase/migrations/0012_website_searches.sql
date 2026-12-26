-- An empty website field is unknown. "No website" needs a search that a person wrote down.

alter table audits drop constraint audits_outcome_check;
alter table audits add constraint audits_outcome_check check (outcome in
  ('checked','insecure','bad_certificate','dead','verifying','unlisted','no_website','lookup_failed','provider_unavailable','not_allowed','unknown'));
-- Each search by a person: when, who, where they looked, what came of it. Newest last (WebsiteSearch in src/lib/audit.ts).
alter table audits add column searches jsonb not null default '[]';

-- Until now an empty field alone was called "no website" and scored. What is known about fit and contact stays.
with opened as (
  update audits set outcome = 'unlisted' where outcome = 'no_website' returning id, tenant_id, prospect_id
)
update prospects p set opportunity = null, confidence = 0,
  score_detail = p.score_detail || jsonb_build_object('version', 3, 'need', null,
    'reasons', coalesce(p.score_detail->'reasons', '[]') - 'Our records list no website of their own.',
    'unknowns', (coalesce(p.score_detail->'unknowns', '[]') - 'Whether they have a website we missed') || '["The website: our records list none, and nobody has searched for one"]')
from opened o where p.tenant_id = o.tenant_id and p.id = o.prospect_id and p.audit_id = o.id;

-- The database refuses the claim without a search behind it, whatever the app does.
alter table audits add constraint audits_no_website_searched check (outcome <> 'no_website' or (searches->-1->>'result') is not distinct from 'none');

-- As in 0009, with the searches that a new check carries over.
create or replace function finish_audit(p_tenant uuid, p_audit uuid, p_prospect uuid, p_was text, p_result jsonb, p_score jsonb, p_look_again timestamptz)
returns boolean language plpgsql set search_path = public, pg_temp as $$
begin
  update audits set status = 'done', outcome = p_result->>'outcome', final_url = p_result->>'final_url', note = p_result->>'note',
    findings = p_result->'findings', pages = p_result->'pages', looks = looks || (p_result->'looks'), searches = coalesce(p_result->'searches', '[]'), finished_at = now()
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

-- Adds a person's search to the check that counts, with the score it gives, all or nothing.
-- False when the prospect got a website, another check or a do-not-contact mark meanwhile.
create function record_website_search(p_tenant uuid, p_prospect uuid, p_audit uuid, p_seen int, p_search jsonb, p_outcome text, p_note text, p_score jsonb)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare p prospects%rowtype;
begin
  select * into p from prospects where tenant_id = p_tenant and id = p_prospect for update;
  if p.id is null or p.audit_id is distinct from p_audit or is_suppressed(p_tenant, p_prospect)
    or exists (select 1 from audits where tenant_id = p_tenant and prospect_id = p_prospect and status = 'queued') then return false; end if;
  -- p_seen: how many searches the caller knew of, so two people at once cannot overwrite each other.
  update audits set searches = searches || jsonb_build_array(p_search), outcome = p_outcome, note = p_note, finished_at = now()
    where tenant_id = p_tenant and id = p_audit and status = 'done' and jsonb_array_length(searches) = p_seen
      and (outcome in ('unlisted','no_website') or (outcome = 'unknown' and p.website is null));
  if not found then return false; end if;
  update prospects set audited_at = now(), opportunity = (p_score->>'opportunity')::int, confidence = (p_score->>'confidence')::int, score_detail = p_score->'detail', updated_at = now()
    where tenant_id = p_tenant and id = p_prospect;
  return true;
end $$;
revoke all on function record_website_search(uuid, uuid, uuid, int, jsonb, text, text, jsonb) from public, anon, authenticated;
grant execute on function record_website_search(uuid, uuid, uuid, int, jsonb, text, text, jsonb) to service_role;

-- As in 0009: an empty field settles nothing either.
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
        count(*) filter (where status = 'done' and outcome in ('unknown','not_allowed','lookup_failed','provider_unavailable','verifying','unlisted'))::int unclear,
        count(*) filter (where status = 'failed')::int failed, count(*) filter (where status = 'queued')::int waiting,
        count(*) filter (where status = 'cancelled')::int cancelled, max(finished_at) as last_finished
      from audits where run_id = r.id
    ) a on r.kind = 'check'
    where r.tenant_id = p_tenant
    order by r.created_at desc limit least(greatest(p_limit, 1), 100)
  ) x
$$;
