-- Work that keeps ending its worker stops after five tries instead of running for ever.

-- As in 0004, and work found abandoned after its fifth try is marked failed instead of handed out
-- again: a worker that was killed cannot count its own tries (MAX_ATTEMPTS in src/lib/server/jobs.ts).
-- Work of a suspended company waits.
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
        and s.name = case x.kind when 'audit' then 'checks' when 'delivery' then 'crm' else 'search' end)
      and not exists (select 1 from tenants t where t.id = x.tenant_id and t.plan_status = 'suspended')
    order by (select count(*) from jobs r where r.tenant_id = x.tenant_id and r.status = 'running'), x.run_at, x.id
    limit least(greatest(p_limit, 1), 20)
    for update skip locked
  )
  returning jobs.*;
end $$;
