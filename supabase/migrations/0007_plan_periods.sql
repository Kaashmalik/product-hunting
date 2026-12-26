-- Invoices follow the plans a company really had, and only staff end a suspension.

-- `past_due` comes from unpaid invoices and ends by itself. `suspended` is set and ended by staff only.
alter table tenants drop constraint tenants_plan_status_check;
alter table tenants add constraint tenants_plan_status_check check (plan_status in ('pilot','active','past_due','suspended','cancelled'));

-- Which plan a company had on which days, and the monthly price agreed then. Invoices are made from
-- this, so a later change of plan, price or country cannot reach a month that has passed.
create table subscription_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  plan text not null check (plan in ('starter','growth','agency')),
  currency text not null check (currency in ('PKR','USD')),
  price bigint not null check (price > 0),   -- minor units a month
  started_on date not null,
  ended_on date check (ended_on >= started_on),   -- the first day without it
  created_at timestamptz not null default now()
);
create unique index subscription_periods_one_open on subscription_periods (tenant_id) where ended_on is null;
create index subscription_periods_tenant on subscription_periods (tenant_id, started_on);

-- Companies already on a paid plan, at the prices of the day this was written. When a cancelled
-- company stopped was never stored, so those get no period.
insert into subscription_periods (tenant_id, plan, currency, price, started_on)
select t.id, t.plan, c.currency, case when c.currency = 'PKR' then c.pkr else c.usd end, t.active_since
from tenants t join (values
  ('starter', 'PKR', 799900, 2900), ('growth', 'PKR', 2199900, 7900), ('agency', 'PKR', 5499900, 19900),
  ('starter', 'USD', 799900, 2900), ('growth', 'USD', 2199900, 7900), ('agency', 'USD', 5499900, 19900)
) c(plan, currency, pkr, usd) on c.plan = t.plan and c.currency = case when t.country = 'PK' then 'PKR' else 'USD' end
where t.active_since is not null and t.plan_status in ('active','past_due');

-- The only way to change a plan: the status and the period change together. Days while suspended or
-- cancelled are not billed. Returns the day billing started, or null.
create function set_plan(p_tenant uuid, p_plan text, p_status text, p_currency text, p_price bigint) returns date
language plpgsql set search_path = public, pg_temp as $$
declare
  t tenants%rowtype;
  o subscription_periods%rowtype;
  v_today date := (now() at time zone 'utc')::date;
  v_paying boolean := p_plan <> 'pilot' and p_status in ('active','past_due');
  v_since date;
begin
  select * into strict t from tenants where id = p_tenant for update;
  select * into o from subscription_periods where tenant_id = p_tenant and ended_on is null;
  if o.id is not null and (not v_paying or o.plan <> p_plan) then
    update subscription_periods set ended_on = greatest(v_today, o.started_on) where id = o.id;
  end if;
  if v_paying and (o.id is null or o.plan <> p_plan) then
    insert into subscription_periods (tenant_id, plan, currency, price, started_on) values (p_tenant, p_plan, p_currency, p_price, v_today);
  end if;
  v_since := case when p_plan = 'pilot' then null when v_paying and o.id is null then v_today else t.active_since end;
  update tenants set plan = p_plan, plan_status = p_status, active_since = v_since where id = p_tenant;
  return v_since;
end $$;

-- A live concept page, as in 0002; a suspended company shows none.
create or replace function open_concept(p_hash text) returns jsonb language sql set search_path = public, pg_temp as $$
  update concepts c set views = views + 1
  from prospects p, tenants t
  where c.token_hash = p_hash and c.revoked_at is null and c.expires_at > now()
    and p.id = c.prospect_id and p.status <> 'rejected'
    and t.id = c.tenant_id and t.plan_status not in ('cancelled','suspended')
  returning jsonb_build_object('content', c.content, 'business', p.name, 'phone', p.phone_e164, 'city', p.city, 'by', t.name, 'expiresAt', c.expires_at)
$$;

alter table subscription_periods enable row level security;
revoke all on subscription_periods from public, anon, authenticated, service_role;
grant select, insert, update (ended_on) on subscription_periods to service_role;
-- An invoice can be paid or cancelled, never rewritten. Deleting a whole company still removes its invoices.
revoke update, delete, truncate on invoices from service_role;
grant update (status, reference, paid_at) on invoices to service_role;

revoke all on function set_plan(uuid, text, text, text, bigint) from public, anon, authenticated;
grant execute on function set_plan(uuid, text, text, text, bigint) to service_role;
