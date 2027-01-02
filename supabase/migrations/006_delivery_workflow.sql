-- Phase 2: atomic Deliver / Skip / Edit. Forward-only; run once after 005. Changes no existing rows.
begin;
alter table delivery_records add column version integer not null default 0;

create table delivery_audit (
  id bigint generated always as identity primary key,
  business_id uuid not null references businesses(id), delivery_id uuid not null references delivery_records(id) on delete cascade,
  user_id uuid not null, changed_at timestamptz not null default now(), old_values jsonb not null, new_values jsonb not null);
create index on delivery_audit(delivery_id, changed_at);
alter table delivery_audit enable row level security;
create policy delivery_audit_r on delivery_audit for select to authenticated using (is_manager(business_id));  -- written only by save_delivery
revoke insert, update, delete on delivery_audit from authenticated, anon;

-- Clients may still create the day's PENDING list, but every later change goes through save_delivery().
drop policy delivery_records_u on delivery_records;
drop policy delivery_items_u on delivery_items;
drop policy delivery_records_i on delivery_records;
create policy delivery_records_i on delivery_records for insert to authenticated
  with check (is_member(business_id) and status = 'PENDING' and version = 0 and delivered_at is null);
drop policy delivery_items_i on delivery_items;
create policy delivery_items_i on delivery_items for insert to authenticated with check (
  is_member(business_id) and actual_qty = 0
  and exists (select 1 from delivery_records r where r.id = delivery_id and r.status = 'PENDING')
  and (exists (select 1 from products p where p.id = product_id and p.business_id = delivery_items.business_id and p.unit = delivery_items.unit and p.price_paise = rate_paise)
    or exists (select 1 from customer_product_plans c join delivery_records r on r.customer_id = c.customer_id
               where r.id = delivery_id and c.product_id = delivery_items.product_id and c.price_paise = rate_paise)));

-- p_items: [{"product_id":uuid,"qty":integer ml|packets}] = everything actually delivered. Prices are decided here, never by the client.
create function public.save_delivery(p_delivery uuid, p_version integer, p_status text, p_items jsonb default '[]', p_message text default null)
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

  update delivery_items set actual_qty = 0 where delivery_id = r.id;   -- removed lines stay, at zero
  for it in select key::uuid as pid, value::int as qty from jsonb_each_text(wanted) loop
    update delivery_items set actual_qty = it.qty where delivery_id = r.id and product_id = it.pid;   -- keeps the saved price
    if found then continue; end if;
    select * into p from products where id = it.pid and business_id = r.business_id and active;
    if p.id is null or p.demo_batch_id is distinct from r.demo_batch_id then raise exception 'Invalid product'; end if;
    select price_paise into rate from customer_product_plans
      where customer_id = r.customer_id and product_id = p.id and active and start_date <= r.delivery_date and (end_date is null or end_date >= r.delivery_date)
      order by start_date desc, created_at desc limit 1;
    insert into delivery_items(business_id, delivery_id, product_id, planned_qty, actual_qty, rate_paise, unit, demo_batch_id)
      values (r.business_id, r.id, p.id, 0, it.qty, coalesce(rate, p.price_paise), p.unit, r.demo_batch_id);
  end loop;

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
revoke all on function save_delivery(uuid,integer,text,jsonb,text) from public, anon;
grant execute on function save_delivery(uuid,integer,text,jsonb,text) to authenticated;
commit;
