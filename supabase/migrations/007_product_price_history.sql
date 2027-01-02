-- Product price history; delivery priced at confirmation. Forward-only, run once after 006. Changes no delivery price or bill.
begin;
alter table products add column brand text;
alter table delivery_items add column priced_at timestamptz;
alter table customer_product_plans add column custom_price boolean not null default false;

create table product_price_history (
  id bigint generated always as identity primary key,
  business_id uuid not null references businesses(id), product_id uuid not null references products(id) on delete cascade,
  price_paise integer not null check (price_paise >= 0), effective_at timestamptz not null default clock_timestamp(),
  created_by uuid, reason text, created_at timestamptz not null default now(), unique (product_id, effective_at));
create index on product_price_history(business_id, product_id, effective_at desc);
alter table product_price_history enable row level security;
create policy price_history_r on product_price_history for select to authenticated using (is_member(business_id));
revoke insert, update, delete on product_price_history from authenticated, anon;   -- written only by the trigger
insert into product_price_history(business_id, product_id, price_paise, reason) select business_id, id, price_paise, 'Initial price' from products;

-- Every way of setting a price (RPC, API, demo seed) leaves a history row.
create function public.log_product_price() returns trigger language plpgsql security definer set search_path = public as $$ begin
  if tg_op = 'INSERT' or new.price_paise is distinct from old.price_paise then
    insert into product_price_history(business_id, product_id, price_paise, created_by, reason)
      values (new.business_id, new.id, new.price_paise, auth.uid(), nullif(current_setting('app.price_reason', true), ''));
  end if; return null; end $$;
create trigger t_price_log after insert or update on products for each row execute function log_product_price();

create function public.set_product_price(p_product uuid, p_price integer, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p products; begin
  select * into p from products where id = p_product for update;
  if p.id is null or not is_manager(p.business_id) then raise exception 'Not allowed'; end if;
  if p_price is null or p_price <= 0 or p_price > 10000000 then raise exception 'Invalid price'; end if;
  perform set_config('app.price_reason', coalesce(left(p_reason, 200), ''), true);
  update products set price_paise = p_price where id = p_product;
  perform set_config('app.price_reason', '', true);
end $$;
revoke all on function set_product_price(uuid,integer,text) from public, anon;
grant execute on function set_product_price(uuid,integer,text) to authenticated;

-- A special price is versioned: close the plan and add a new one.
create function public.plan_price_fixed() returns trigger language plpgsql set search_path = public as $$ begin
  if new.price_paise <> old.price_paise or new.custom_price <> old.custom_price then raise exception 'Plan price cannot be edited; add a new plan'; end if; return new; end $$;
create trigger t_plan_price before update on customer_product_plans for each row execute function plan_price_fixed();

create or replace function public.save_delivery(p_delivery uuid, p_version integer, p_status text, p_items jsonb default '[]', p_message text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare r delivery_records; c customers; p products; it record; role_ text; rate integer;
        old_items jsonb; new_items jsonb; wanted jsonb; was jsonb; log_ whatsapp_logs;
begin
  select * into r from delivery_records where id = p_delivery for update;   -- concurrent saves queue here
  select role into role_ from business_members where business_id = r.business_id and user_id = auth.uid() and active;
  if role_ is null then raise exception 'Not allowed'; end if;
  if role_ = 'worker' and r.worker_id is not null and r.worker_id <> auth.uid() then raise exception 'Not allowed: assigned to another worker'; end if;
  if p_status is null or p_status not in ('DELIVERED','CUSTOMER_SKIP') then raise exception 'Invalid status'; end if;
  if r.status not in ('PENDING','DELIVERED','CUSTOMER_SKIP') then raise exception 'This record cannot be edited'; end if;
  if p_status = 'CUSTOMER_SKIP' then p_items := '[]'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'Invalid items'; end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where e->>'product_id' is null or coalesce(e->>'qty','') !~ '^[1-9][0-9]{0,4}$') then raise exception 'Invalid quantity'; end if;
  if p_status = 'DELIVERED' and jsonb_array_length(p_items) = 0 then raise exception 'Add at least one product'; end if;
  select coalesce(jsonb_object_agg(e->>'product_id', (e->>'qty')::int), '{}') into wanted from jsonb_array_elements(p_items) e;
  if (select count(*) from jsonb_object_keys(wanted)) <> jsonb_array_length(p_items) then raise exception 'Duplicate product'; end if;
  select coalesce(jsonb_object_agg(product_id, actual_qty) filter (where actual_qty > 0), '{}') into was from delivery_items where delivery_id = r.id;
  if r.status = p_status and was = wanted then return r.version; end if;   -- repeated press: nothing to do
  if r.version is distinct from p_version then raise exception 'STALE: this delivery was changed by someone else'; end if;
  if exists (select 1 from monthly_bills where customer_id = r.customer_id and status = 'ACTIVE' and bill_month = date_trunc('month', r.delivery_date)::date)
    then raise exception 'BILLED: void the monthly bill before editing'; end if;
  select * into c from customers where id = r.customer_id;
  select coalesce(jsonb_agg(to_jsonb(i) order by i.product_id), '[]') into old_items from delivery_items i where delivery_id = r.id;
  select * into log_ from whatsapp_logs where delivery_id = r.id;

  -- A price is locked only while the record is DELIVERED. Anything else is priced at this confirmation.
  update delivery_items set priced_at = case when r.status = 'DELIVERED' and (actual_qty > 0 or priced_at is not null) then coalesce(priced_at, now()) end,
    actual_qty = 0 where delivery_id = r.id;
  for it in select key::uuid as pid, value::int as qty from jsonb_each_text(wanted) order by key loop
    update delivery_items set actual_qty = it.qty where delivery_id = r.id and product_id = it.pid and priced_at is not null;
    if found then continue; end if;
    -- FOR SHARE: waits for a price change in progress and reads its result
    select * into p from products where id = it.pid and business_id = r.business_id for share;
    if p.id is null or p.demo_batch_id is distinct from r.demo_batch_id
       or (not p.active and not exists (select 1 from delivery_items where delivery_id = r.id and product_id = it.pid)) then raise exception 'Invalid product'; end if;
    select price_paise into rate from customer_product_plans
      where customer_id = r.customer_id and product_id = p.id and custom_price and active and start_date <= r.delivery_date and (end_date is null or end_date >= r.delivery_date)
      order by start_date desc, created_at desc limit 1;
    rate := coalesce(rate, p.price_paise);
    if exists (select 1 from jsonb_array_elements(p_items) e where (e->>'product_id')::uuid = p.id and (e->>'rate')::int <> rate) then raise exception 'PRICE_CHANGED'; end if;
    insert into delivery_items(business_id, delivery_id, product_id, planned_qty, actual_qty, rate_paise, unit, demo_batch_id, priced_at)
      values (r.business_id, r.id, p.id, 0, it.qty, rate, p.unit, r.demo_batch_id, now())
      on conflict (delivery_id, product_id) do update set actual_qty = excluded.actual_qty, rate_paise = excluded.rate_paise, priced_at = excluded.priced_at;
  end loop;
  if p_status = 'CUSTOMER_SKIP' then update delivery_items set priced_at = null where delivery_id = r.id; end if;

  update delivery_records set status = p_status, version = version + 1, marked_by = auth.uid(), updated_at = now(),
    delivered_at = case when p_status = 'DELIVERED' then coalesce(delivered_at, now()) end where id = r.id;

  if p_status = 'CUSTOMER_SKIP' then delete from whatsapp_logs where delivery_id = r.id;
  elsif p_message is not null then
    insert into whatsapp_logs(business_id, delivery_id, customer_id, language, message, demo_batch_id)
      values (r.business_id, r.id, r.customer_id, coalesce(c.language, 'en'), p_message, r.demo_batch_id)
    on conflict (delivery_id) do update set message = excluded.message, status = 'PENDING', opened_at = null, sent_at = null, sent_by = null;
  end if;

  select coalesce(jsonb_agg(to_jsonb(i) order by i.product_id), '[]') into new_items from delivery_items i where delivery_id = r.id;
  insert into delivery_audit(business_id, delivery_id, user_id, old_values, new_values)
    values (r.business_id, r.id, auth.uid(), jsonb_build_object('status', r.status, 'items', old_items, 'whatsapp', to_jsonb(log_)),
            jsonb_build_object('status', p_status, 'items', new_items));
  return r.version + 1;
end $$;
commit;
