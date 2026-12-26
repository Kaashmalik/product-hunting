-- Subscriptions that are paid before they start, by month or year, confirmed by hand by staff.
--
-- Companies that pay after the month (0007) keep doing so until staff start a prepaid subscription for
-- them and it begins. Their invoices, payments and periods are not changed or read differently. No
-- payment provider is involved: whatever brings the money, access follows from the records here.
-- Days are UTC days, amounts are minor units, and every change locks the company first.

create function utc_day() returns date language sql stable set search_path = public, pg_temp as $$ select (now() at time zone 'utc')::date $$;

alter table tenants drop constraint tenants_plan_status_check;
alter table tenants add constraint tenants_plan_status_check check (plan_status in ('pilot','pending','trial','active','grace','expired','past_due','suspended','cancelled'));

-- `arrears` is an invoice for a month that has passed; all existing ones are. The others are for a term to come.
alter table invoices alter column period_start drop not null, alter column period_end drop not null, drop constraint invoices_tenant_id_period_start_key,
  add column kind text not null default 'arrears' check (kind in ('arrears','first','renewal','upgrade')),
  add column due_on date,
  add column buys jsonb;   -- plan, cycle and price that paying it brings
alter table invoices add column arrears_month date generated always as (case when kind = 'arrears' then period_start end) stored,
  add constraint invoices_kind_complete check (case when kind = 'arrears' then period_start is not null and period_end is not null else due_on is not null and buys is not null end),
  add constraint invoices_arrears_once unique (tenant_id, arrears_month);
create unique index invoices_one_offer on invoices (tenant_id) where status = 'open' and kind <> 'arrears';
create sequence invoice_number;

create table subscriptions (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  -- What the next term will be. The one in use is in `terms`.
  plan text not null check (plan in ('starter','growth','agency')),
  cycle text not null check (cycle in ('month','year')),
  currency text not null check (currency in ('PKR','USD')),
  price bigint not null check (price > 0),   -- a cycle, as agreed
  moved boolean not null,   -- false while the company still pays after the month
  trial_ends date,
  trial_used boolean not null default false,
  anchor date,        -- the first day of the first term without a gap; the day of the month follows it
  paid_until date,    -- the first day not paid
  ending boolean not null default false,   -- not renewed
  created_at timestamptz not null default now()
);
create table terms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  invoice_id uuid not null unique references invoices(id) on delete cascade,
  plan text not null check (plan in ('starter','growth','agency')),
  cycle text not null check (cycle in ('month','year')),
  currency text not null,
  price bigint not null check (price > 0),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),   -- the first day after it; earlier than paid for after an upgrade
  full_days int not null check (full_days > 0),   -- of the whole cycle, to work out an upgrade
  created_at timestamptz not null default now()
);
create index terms_tenant on terms (tenant_id, starts_on);
create table payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  invoice_id uuid not null references invoices(id) on delete cascade,
  kind text not null check (kind in ('payment','refund')),
  refund_of uuid references payments(id) on delete cascade,
  amount bigint not null check (amount > 0),
  currency text not null check (currency in ('PKR','USD')),
  method text not null check (method in ('bank','wallet','service','other','credit')),
  reference text,
  paid_on date not null,
  created_at timestamptz not null default now(),
  check ((kind = 'refund') = (refund_of is not null)),
  check (method = 'credit' or char_length(btrim(reference)) >= 2)
);
create index payments_invoice on payments (invoice_id);
create index payments_tenant on payments (tenant_id, created_at);
create index payments_refund on payments (refund_of) where refund_of is not null;
create unique index payments_reference_once on payments (lower(btrim(reference))) where kind = 'payment' and reference is not null;
-- The balance is the sum.
create table credits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  currency text not null check (currency in ('PKR','USD')),
  amount bigint not null check (amount <> 0),
  note text not null,
  created_at timestamptz not null default now()
);
create index credits_tenant on credits (tenant_id, currency);

-- The end of a term of `p_months` from `p_from`. Counted from the anchor, so 31 January gives 28 February and then 31 March.
create function term_end(p_anchor date, p_from date, p_months int) returns date language sql immutable set search_path = public, pg_temp as $$
  select (p_anchor + make_interval(months => ((extract(year from p_from) - extract(year from p_anchor)) * 12 + extract(month from p_from) - extract(month from p_anchor))::int + p_months))::date
$$;
create function cycle_months(p_cycle text) returns int language sql immutable set search_path = public, pg_temp as $$ select case p_cycle when 'year' then 12 else 1 end $$;
create function invoice_paid(p_invoice uuid) returns bigint language sql stable set search_path = public, pg_temp as $$
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0)::bigint from payments where invoice_id = p_invoice
$$;
create function credit_balance(p_tenant uuid, p_currency text) returns bigint language sql stable set search_path = public, pg_temp as $$
  select coalesce(sum(amount), 0)::bigint from credits where tenant_id = p_tenant and currency = p_currency
$$;

-- Plan and status follow from the dates. A suspension stays unless `p_lift`. The number of grace days is GRACE_DAYS in plans.ts too.
create function settle_subscription(p_tenant uuid, p_lift boolean default false) returns text
language plpgsql set search_path = public, pg_temp as $$
declare s subscriptions%rowtype; v_day date := utc_day(); v text;
begin
  select * into s from subscriptions where tenant_id = p_tenant and moved;
  if s.tenant_id is null then return null; end if;
  v := case when s.trial_ends > v_day then 'trial'
    when s.paid_until > v_day then 'active'
    when s.paid_until + 7 > v_day and not s.ending then 'grace'
    when s.trial_ends is null and s.paid_until is null and not s.ending then 'pending'
    else 'expired' end;
  update tenants t set
    plan = case when v = 'trial' then s.plan when v in ('active','grace') then (select x.plan from terms x where x.tenant_id = p_tenant and x.starts_on <= v_day order by x.starts_on desc, x.created_at desc limit 1) else t.plan end,
    plan_status = case when t.plan_status = 'suspended' and not p_lift then 'suspended' else v end,
    active_since = case when v = 'active' then coalesce(t.active_since, v_day) else t.active_since end
    where id = p_tenant;
  return v;
end $$;

-- Takes back the open offer. Once money came in for it, that has to be dealt with first.
create function drop_offer(p_tenant uuid) returns void
language plpgsql set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  select id into v_id from invoices where tenant_id = p_tenant and status = 'open' and kind <> 'arrears' for update;
  if v_id is null then return; end if;
  if invoice_paid(v_id) <> 0 then raise exception 'STAFF:partpaid'; end if;
  update invoices set status = 'void' where id = v_id;
end $$;

create function make_offer(p_tenant uuid, p_kind text, p_currency text, p_lines jsonb, p_start date, p_end date, p_due date, p_buys jsonb, p_tax int) returns void
language plpgsql set search_path = public, pg_temp as $$
declare v_sum bigint; v_tax bigint;
begin
  select sum((l ->> 'amount')::bigint) into v_sum from jsonb_array_elements(p_lines) l;
  if v_sum <= 0 then raise exception 'STAFF:invalid'; end if;
  v_tax := case when p_currency = 'PKR' then round(v_sum * greatest(0, coalesce(p_tax, 0)) / 10000.0) else 0 end;
  insert into invoices (tenant_id, number, kind, period_start, period_end, currency, lines, total, due_on, buys)
    values (p_tenant, 'MP-' || to_char(utc_day(), 'YYYY') || '-' || lpad(nextval('invoice_number')::text, 5, '0'), p_kind, p_start, p_end, p_currency,
      p_lines || case when v_tax > 0 then jsonb_build_array(jsonb_build_object('label', 'Sales tax (' || (p_tax / 100.0)::float8 || '%)', 'amount', v_tax)) else '[]' end, v_sum + v_tax, p_due, p_buys);
end $$;

-- The first term, whose days are known when it is paid, or the next one from a week before it starts.
create function offer_next(p_tenant uuid, p_tax int) returns boolean
language plpgsql set search_path = public, pg_temp as $$
declare s subscriptions%rowtype; v_day date := utc_day(); v_buys jsonb; v_lines jsonb;
begin
  select * into s from subscriptions where tenant_id = p_tenant;
  if s.ending or exists (select 1 from invoices where tenant_id = p_tenant and status = 'open' and kind <> 'arrears') then return false; end if;
  v_buys := jsonb_build_object('plan', s.plan, 'cycle', s.cycle, 'price', s.price);
  v_lines := jsonb_build_array(jsonb_build_object('label', initcap(s.plan) || ' plan, one ' || s.cycle, 'amount', s.price));
  if s.paid_until is null then
    perform make_offer(p_tenant, 'first', s.currency, v_lines, null, null, coalesce(s.trial_ends, v_day + 7), v_buys, p_tax);
    return true;
  end if;
  if s.paid_until - 7 > v_day or s.paid_until + 7 <= v_day then return false; end if;
  perform make_offer(p_tenant, 'renewal', s.currency, v_lines, s.paid_until, term_end(s.anchor, s.paid_until, cycle_months(s.cycle)), s.paid_until, v_buys, p_tax);
  return true;
end $$;

-- A paid invoice becomes a term. It follows on what was paid before, and starts today when there is a gap.
create function begin_term(p_invoice uuid) returns void
language plpgsql set search_path = public, pg_temp as $$
declare i invoices%rowtype; s subscriptions%rowtype; c terms%rowtype; v_day date := utc_day(); v_start date; v_end date; v_anchor date;
begin
  select * into strict i from invoices where id = p_invoice;
  select * into strict s from subscriptions where tenant_id = i.tenant_id for update;
  if i.kind = 'upgrade' then
    select * into c from terms where id = (i.buys ->> 'term')::uuid;
    if c.ends_on <= v_day or c.ends_on <> s.paid_until then raise exception 'STAFF:late'; end if;
    update terms set ends_on = v_day where id = c.id;
    insert into terms (tenant_id, invoice_id, plan, cycle, currency, price, starts_on, ends_on, full_days)
      values (c.tenant_id, i.id, i.buys ->> 'plan', c.cycle, c.currency, (i.buys ->> 'price')::bigint, v_day, c.ends_on, c.full_days);
    update subscriptions set plan = i.buys ->> 'plan', cycle = c.cycle, price = (i.buys ->> 'price')::bigint where tenant_id = s.tenant_id;
  else
    v_start := case when s.paid_until + 7 > v_day then s.paid_until when s.trial_ends > v_day then s.trial_ends else v_day end;
    v_anchor := case when v_start = s.paid_until then s.anchor else v_start end;
    v_end := term_end(v_anchor, v_start, cycle_months(i.buys ->> 'cycle'));
    if exists (select 1 from terms where tenant_id = s.tenant_id and starts_on < v_end and ends_on > v_start and ends_on > starts_on) then raise exception 'Terms would overlap'; end if;
    insert into terms (tenant_id, invoice_id, plan, cycle, currency, price, starts_on, ends_on, full_days)
      values (s.tenant_id, i.id, i.buys ->> 'plan', i.buys ->> 'cycle', i.currency, (i.buys ->> 'price')::bigint, v_start, v_end, v_end - v_start);
    update invoices set period_start = v_start, period_end = v_end where id = i.id;
    update subscriptions set anchor = v_anchor, paid_until = v_end, moved = true where tenant_id = s.tenant_id;
    -- Until yesterday this company paid after the month: that invoice covers the days before this one.
    update subscription_periods set ended_on = greatest(v_day, started_on) where tenant_id = s.tenant_id and ended_on is null;
  end if;
  perform settle_subscription(s.tenant_id);
end $$;

create function set_ending(p_tenant uuid, p_ending boolean, p_tax int) returns void
language plpgsql set search_path = public, pg_temp as $$
declare s subscriptions%rowtype; v text;
begin
  select * into s from subscriptions where tenant_id = p_tenant and moved for update;
  v := settle_subscription(p_tenant);
  if s.tenant_id is null or v = 'expired' or s.ending = p_ending then raise exception 'STAFF:changed'; end if;
  if p_ending then perform drop_offer(p_tenant); end if;
  update subscriptions set ending = p_ending where tenant_id = p_tenant;
  if not p_ending and not exists (select 1 from tenants where id = p_tenant and plan_status = 'suspended') then perform offer_next(p_tenant, p_tax); end if;
  perform settle_subscription(p_tenant);
end $$;

-- For the owner of the company. Returns null, or why not.
create function end_subscription(p_tenant uuid, p_ending boolean, p_tax int) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from tenants where id = p_tenant for update;
  perform set_ending(p_tenant, p_ending, p_tax);
  return null;
exception when raise_exception then return substring(sqlerrm from 'STAFF:([a-z_]+)');
end $$;

-- The nightly job, for one company. Returns whether it made an invoice.
create function renew_subscription(p_tenant uuid, p_tax int) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v text; v_made boolean := false; i invoices%rowtype;
begin
  perform 1 from tenants where id = p_tenant for update;
  v := settle_subscription(p_tenant);
  if v is null then return false; end if;
  select * into i from invoices where tenant_id = p_tenant and status = 'open' and kind in ('renewal','upgrade') for update;
  -- An upgrade ends with the term it was for; a renewal when the grace days are over. Never when part of it was paid.
  if i.id is not null and invoice_paid(i.id) = 0 and (v = 'expired' or (i.kind = 'upgrade' and i.period_end <= utc_day())) then
    update invoices set status = 'void' where id = i.id;
  end if;
  if v in ('active','grace') and not exists (select 1 from tenants where id = p_tenant and plan_status = 'suspended') then v_made := offer_next(p_tenant, p_tax); end if;
  return v_made;
end $$;

create or replace function staff_can(p_role text, p_permission text) returns boolean language sql immutable set search_path = public, pg_temp as $$
  select coalesce(p_permission = any (case p_role
    when 'support' then array['companies.read','invoices.read','work.read','jobs.retry','owners.recover']
    when 'admin' then array['companies.read','invoices.read','work.read','jobs.retry','owners.recover','owners.link','usage.read','staff.read','log.read',
      'plans.manage','companies.suspend','limits.manage','features.manage','payments.confirm']
    when 'owner' then array['companies.read','invoices.read','work.read','jobs.retry','owners.recover','owners.link','usage.read','staff.read','log.read',
      'plans.manage','companies.suspend','limits.manage','features.manage','payments.confirm','refunds.manage','switches.manage','staff.manage']
  end), false)
$$;

create function staff_start_subscription(p_session uuid, p_tenant uuid, p_was_status text, p_plan text, p_cycle text, p_currency text, p_price bigint, p_trial_days int, p_tax int, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenants%rowtype; s subscriptions%rowtype; v_after boolean; v_trial date := utc_day() + p_trial_days;
begin
  select * into t from tenants where id = p_tenant for update;
  if t.id is null then raise exception 'STAFF:gone'; end if;
  perform staff_act(p_session, 'plans.manage', 'subscription.started', p_tenant, null, jsonb_strip_nulls(jsonb_build_object('plan', p_plan, 'cycle', p_cycle, 'currency', p_currency, 'price', p_price, 'trial_days', p_trial_days,
    'was_plan', t.plan, 'was_status', t.plan_status)), p_reason, p_network);
  if p_plan not in ('starter','growth','agency') or p_cycle not in ('month','year') or p_currency not in ('PKR','USD') or p_price not between 1 and 10000000000 or p_trial_days not between 1 and 90 then raise exception 'STAFF:invalid'; end if;
  if t.plan_status <> p_was_status then raise exception 'STAFF:changed'; end if;
  if t.plan_status = 'suspended' then raise exception 'STAFF:suspended'; end if;
  select * into s from subscriptions where tenant_id = p_tenant for update;
  if s.moved and settle_subscription(p_tenant) in ('trial','active','grace') then raise exception 'STAFF:running'; end if;
  if s.trial_used and v_trial is not null then raise exception 'STAFF:trial_used'; end if;
  v_after := exists (select 1 from subscription_periods where tenant_id = p_tenant and ended_on is null);
  perform drop_offer(p_tenant);
  insert into subscriptions (tenant_id, plan, cycle, currency, price, moved, trial_ends, trial_used) values (p_tenant, p_plan, p_cycle, p_currency, p_price, not v_after or v_trial is not null, v_trial, v_trial is not null)
    on conflict (tenant_id) do update set plan = excluded.plan, cycle = excluded.cycle, currency = excluded.currency, price = excluded.price, moved = excluded.moved, trial_ends = excluded.trial_ends,
      trial_used = subscriptions.trial_used or excluded.trial_used, anchor = null, paid_until = null, ending = false;
  if v_trial is not null then update subscription_periods set ended_on = greatest(utc_day(), started_on) where tenant_id = p_tenant and ended_on is null; end if;
  perform offer_next(p_tenant, p_tax);
  perform settle_subscription(p_tenant);
end $$;

-- More, from today: the days left at the new price, less the same days at the old one.
create function staff_upgrade_subscription(p_session uuid, p_tenant uuid, p_plan text, p_price bigint, p_tax int, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s subscriptions%rowtype; c terms%rowtype; v_left int; v_part text; v_size text[] := array['starter','growth','agency'];
begin
  perform 1 from tenants where id = p_tenant for update;
  select * into s from subscriptions where tenant_id = p_tenant and moved for update;
  select * into c from terms where tenant_id = p_tenant and starts_on <= utc_day() and ends_on > utc_day() order by starts_on desc, created_at desc limit 1;
  perform staff_act(p_session, 'plans.manage', 'subscription.upgrade_offered', p_tenant, null, jsonb_build_object('plan', p_plan, 'price', p_price, 'was_plan', c.plan, 'was_price', c.price), p_reason, p_network);
  if c.id is null then raise exception 'STAFF:changed'; end if;
  if c.ends_on <> s.paid_until then raise exception 'STAFF:ahead'; end if;
  if array_position(v_size, p_plan) is null or p_price not between 1 and 10000000000 then raise exception 'STAFF:invalid'; end if;
  if array_position(v_size, p_plan) <= array_position(v_size, c.plan) or p_price <= c.price then raise exception 'STAFF:smaller'; end if;
  perform drop_offer(p_tenant);
  v_left := c.ends_on - utc_day();
  v_part := ', ' || v_left || ' of ' || c.full_days || ' days';
  perform make_offer(p_tenant, 'upgrade', c.currency, jsonb_build_array(jsonb_build_object('label', initcap(p_plan) || ' plan' || v_part, 'amount', round(p_price * v_left::numeric / c.full_days)),
    jsonb_build_object('label', initcap(c.plan) || ' plan, already paid' || v_part, 'amount', -round(c.price * v_left::numeric / c.full_days))),
    utc_day(), c.ends_on, least(utc_day() + 7, c.ends_on), jsonb_build_object('plan', p_plan, 'cycle', c.cycle, 'price', p_price, 'term', c.id), p_tax);
end $$;

-- What the next term will be: a smaller plan, another price, or month instead of year.
create function staff_renew_as(p_session uuid, p_tenant uuid, p_plan text, p_cycle text, p_price bigint, p_tax int, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare s subscriptions%rowtype;
begin
  perform 1 from tenants where id = p_tenant for update;
  select * into s from subscriptions where tenant_id = p_tenant and moved for update;
  perform staff_act(p_session, 'plans.manage', 'subscription.next_term_changed', p_tenant, null, jsonb_build_object('plan', p_plan, 'cycle', p_cycle, 'price', p_price, 'was_plan', s.plan, 'was_cycle', s.cycle, 'was_price', s.price), p_reason, p_network);
  if p_plan not in ('starter','growth','agency') or p_cycle not in ('month','year') or p_price not between 1 and 10000000000 then raise exception 'STAFF:invalid'; end if;
  if s.tenant_id is null or settle_subscription(p_tenant) not in ('trial','active','grace') then raise exception 'STAFF:changed'; end if;
  perform drop_offer(p_tenant);
  update subscriptions set plan = p_plan, cycle = p_cycle, price = p_price where tenant_id = p_tenant;
  if not exists (select 1 from tenants where id = p_tenant and plan_status = 'suspended') then perform offer_next(p_tenant, p_tax); end if;
  perform settle_subscription(p_tenant);
end $$;

create function staff_end_subscription(p_session uuid, p_tenant uuid, p_ending boolean, p_tax int, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from tenants where id = p_tenant for update;
  perform staff_act(p_session, 'plans.manage', case when p_ending then 'subscription.ending' else 'subscription.kept' end, p_tenant, null, '{}', p_reason, p_network);
  perform set_ending(p_tenant, p_ending, p_tax);
end $$;

-- Money that arrived, or credit used, for an open invoice. No amount means all that is open. Paid in full, a term begins.
create function staff_record_payment(p_session uuid, p_invoice uuid, p_amount bigint, p_method text, p_reference text, p_paid_on date, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare i invoices%rowtype; v_open bigint; v_amount bigint; v_ref text := nullif(btrim(p_reference), ''); v_on date := coalesce(p_paid_on, utc_day());
begin
  perform 1 from tenants where id = (select tenant_id from invoices where id = p_invoice) for update;
  select * into i from invoices where id = p_invoice and status = 'open' for update;
  v_open := i.total - invoice_paid(i.id);
  v_amount := coalesce(p_amount, v_open);
  perform staff_act(p_session, 'payments.confirm', 'payment.confirmed', i.tenant_id, i.number, jsonb_build_object('amount', v_amount, 'open', v_open, 'currency', i.currency, 'method', p_method, 'reference', v_ref, 'paid_on', v_on), p_reason, p_network);
  if i.id is null then raise exception 'STAFF:gone'; end if;
  if p_method not in ('bank','wallet','service','other','credit') or (p_method <> 'credit' and char_length(coalesce(v_ref, '')) < 2) or v_on > utc_day() or v_on < utc_day() - 366 then raise exception 'STAFF:invalid'; end if;
  if v_amount < 1 or v_amount > v_open then raise exception 'STAFF:amount'; end if;
  if p_method = 'credit' then
    v_ref := null;
    if v_amount > credit_balance(i.tenant_id, i.currency) then raise exception 'STAFF:amount'; end if;
    insert into credits (tenant_id, currency, amount, note) values (i.tenant_id, i.currency, -v_amount, 'Used for ' || i.number);
  elsif exists (select 1 from invoices where lower(btrim(reference)) = lower(v_ref) and id <> i.id) then raise exception 'STAFF:used';
  end if;
  begin
    insert into payments (tenant_id, invoice_id, kind, amount, currency, method, reference, paid_on) values (i.tenant_id, i.id, 'payment', v_amount, i.currency, p_method, v_ref, v_on);
  exception when unique_violation then raise exception 'STAFF:used';
  end;
  if v_amount < v_open then return; end if;
  update invoices set status = 'paid', paid_at = now(), reference = v_ref where id = i.id;
  if i.kind <> 'arrears' then perform begin_term(i.id); end if;
end $$;

-- Money given back, or turned into credit. The invoice stays as it was, and a term that began goes on.
create function staff_refund(p_session uuid, p_payment uuid, p_amount bigint, p_method text, p_reference text, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare p payments%rowtype; v_ref text := nullif(btrim(p_reference), ''); v_number text;
begin
  perform 1 from tenants where id = (select tenant_id from payments where id = p_payment) for update;
  select * into p from payments where id = p_payment and kind = 'payment' for update;
  select number into v_number from invoices where id = p.invoice_id;
  perform staff_act(p_session, 'refunds.manage', 'payment.refunded', p.tenant_id, v_number, jsonb_build_object('amount', p_amount, 'currency', p.currency, 'method', p_method, 'reference', v_ref), p_reason, p_network);
  if p.id is null then raise exception 'STAFF:gone'; end if;
  if p_method not in ('bank','wallet','service','other','credit') or (p.method = 'credit' and p_method <> 'credit') or (p_method <> 'credit' and char_length(coalesce(v_ref, '')) < 2) then raise exception 'STAFF:invalid'; end if;
  if p_amount is null or p_amount < 1 or p_amount > p.amount - (select coalesce(sum(amount), 0) from payments where refund_of = p.id) then raise exception 'STAFF:amount'; end if;
  insert into payments (tenant_id, invoice_id, kind, refund_of, amount, currency, method, reference, paid_on)
    values (p.tenant_id, p.invoice_id, 'refund', p.id, p_amount, p.currency, p_method, case when p_method = 'credit' then null else v_ref end, utc_day());
  if p_method = 'credit' then insert into credits (tenant_id, currency, amount, note) values (p.tenant_id, p.currency, p_amount, 'Paid before for ' || v_number); end if;
end $$;

-- A credit without a payment, for example for days the app was down; less than zero takes one back.
create function staff_credit(p_session uuid, p_tenant uuid, p_currency text, p_amount bigint, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from tenants where id = p_tenant for update;
  if not found then raise exception 'STAFF:gone'; end if;
  perform staff_act(p_session, 'refunds.manage', 'credit.changed', p_tenant, null, jsonb_build_object('amount', p_amount, 'currency', p_currency), p_reason, p_network);
  if p_currency not in ('PKR','USD') or p_amount is null or abs(p_amount) not between 1 and 10000000000 then raise exception 'STAFF:invalid'; end if;
  if credit_balance(p_tenant, p_currency) + p_amount < 0 then raise exception 'STAFF:amount'; end if;
  insert into credits (tenant_id, currency, amount, note) values (p_tenant, p_currency, p_amount, case when p_amount > 0 then 'Given by MTK' else 'Taken back by MTK' end);
end $$;

drop function staff_settle_invoice(uuid, uuid, boolean, text, text, text);
create function staff_void_invoice(p_session uuid, p_invoice uuid, p_reason text, p_network text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare i invoices%rowtype;
begin
  perform 1 from tenants where id = (select tenant_id from invoices where id = p_invoice) for update;
  select * into i from invoices where id = p_invoice and status = 'open' for update;
  perform staff_act(p_session, 'payments.confirm', 'invoice.void', i.tenant_id, i.number, jsonb_build_object('total', i.total, 'currency', i.currency), p_reason, p_network);
  if i.id is null then raise exception 'STAFF:gone'; end if;
  if invoice_paid(i.id) <> 0 then raise exception 'STAFF:partpaid'; end if;
  update invoices set status = 'void' where id = i.id;
end $$;

-- As in 0010, for the pilot, suspensions, and companies that already pay after the month. A prepaid company is only stopped and started here.
create or replace function staff_set_plan(p_session uuid, p_tenant uuid, p_plan text, p_status text, p_was_plan text, p_was_status text, p_currency text, p_price bigint, p_reason text, p_network text) returns date
language plpgsql security definer set search_path = public, pg_temp as $$
declare t tenants%rowtype; s subscriptions%rowtype; v_stop boolean;
begin
  select * into t from tenants where id = p_tenant for update;
  if t.id is null then raise exception 'STAFF:gone'; end if;
  select * into s from subscriptions where tenant_id = p_tenant for update;
  v_stop := p_plan = t.plan and p_status <> t.plan_status and 'suspended' in (p_status, t.plan_status) and p_status <> 'cancelled';
  if p_status not in ('pilot','active','suspended','cancelled') or (p_status in ('pilot','active') and (p_plan = 'pilot') <> (p_status = 'pilot')) then raise exception 'STAFF:invalid'; end if;
  perform staff_act(p_session, case when v_stop then 'companies.suspend' else 'plans.manage' end,
    case when p_status = 'suspended' and v_stop then 'company.suspended' when v_stop then 'company.reactivated' else 'plan.changed' end,
    p_tenant, null, jsonb_build_object('plan', p_plan, 'status', p_status, 'was_plan', t.plan, 'was_status', t.plan_status), p_reason, p_network);
  if t.plan <> p_was_plan or t.plan_status <> p_was_status then raise exception 'STAFF:changed'; end if;
  if s.moved then
    if v_stop then
      if p_status = 'suspended' then update tenants set plan_status = 'suspended' where id = p_tenant; else perform settle_subscription(p_tenant, true); end if;
      return t.active_since;
    end if;
    if p_status <> 'pilot' or s.trial_used or exists (select 1 from terms where tenant_id = p_tenant) then raise exception 'STAFF:prepaid'; end if;
    -- Nothing was paid or used yet: back to the pilot.
    perform drop_offer(p_tenant);
    delete from subscriptions where tenant_id = p_tenant;
  elsif p_status = 'active' and not exists (select 1 from subscription_periods where tenant_id = p_tenant) then raise exception 'STAFF:prepaid';
  end if;
  return set_plan(p_tenant, p_plan, p_status, p_currency, p_price);
end $$;

create or replace function set_overdue(p_tenant uuid, p_late boolean) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update tenants set plan_status = case when p_late then 'past_due' else 'active' end
    where id = p_tenant and plan_status = case when p_late then 'active' else 'past_due' end
      and not exists (select 1 from subscriptions where tenant_id = p_tenant and moved);
  return found;
end $$;

do $$
declare x text; v_old text; v_new text;
begin
  select pg_get_functiondef('staff_companies(uuid)'::regprocedure) into v_old;
  v_new := replace(v_old, '''openInvoices'',', '''subscription'', (select to_jsonb(s) - ''tenant_id'' from subscriptions s where s.tenant_id = t.id), ''openInvoices'',');
  if v_new = v_old then raise exception 'Nothing to change in staff_companies'; end if;
  execute v_new;
  select pg_get_functiondef('staff_overview()'::regprocedure) into v_old;
  v_new := replace(v_old, 'filter (where created_at < now() - interval ''14 days'')) from invoices', 'filter (where case when due_on is null then created_at < now() - interval ''14 days'' else due_on < utc_day() end)) from invoices');
  if v_new = v_old then raise exception 'Nothing to change in staff_overview'; end if;
  execute v_new;

  foreach x in array array['subscriptions','terms','payments','credits'] loop
    execute format('alter table %I enable row level security', x);
    execute format('revoke all on %I from public, anon, authenticated, service_role', x);
    execute format('grant select on %I to service_role', x);
  end loop;
  -- Only called by the functions below.
  foreach x in array array['settle_subscription(uuid, boolean)', 'drop_offer(uuid)', 'make_offer(uuid, text, text, jsonb, date, date, date, jsonb, integer)', 'offer_next(uuid, integer)', 'begin_term(uuid)', 'set_ending(uuid, boolean, integer)',
    'term_end(date, date, integer)', 'cycle_months(text)', 'invoice_paid(uuid)', 'credit_balance(uuid, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', x);
  end loop;
  foreach x in array array['utc_day()', 'end_subscription(uuid, boolean, integer)', 'renew_subscription(uuid, integer)', 'staff_start_subscription(uuid, uuid, text, text, text, text, bigint, integer, integer, text, text)',
    'staff_upgrade_subscription(uuid, uuid, text, bigint, integer, text, text)', 'staff_renew_as(uuid, uuid, text, text, bigint, integer, text, text)', 'staff_end_subscription(uuid, uuid, boolean, integer, text, text)',
    'staff_record_payment(uuid, uuid, bigint, text, text, date, text, text)', 'staff_refund(uuid, uuid, bigint, text, text, text, text)', 'staff_credit(uuid, uuid, text, bigint, text, text)', 'staff_void_invoice(uuid, uuid, text, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', x);
    execute format('grant execute on function %s to service_role', x);
  end loop;
end $$;
revoke all on sequence invoice_number from public, anon, authenticated, service_role;
-- The app itself still makes the invoices for months that have passed, and only those.
revoke insert on invoices from service_role;
grant insert (tenant_id, number, period_start, period_end, currency, lines, total) on invoices to service_role;
