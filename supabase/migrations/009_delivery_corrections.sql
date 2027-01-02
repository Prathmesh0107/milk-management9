-- Run once after 008. A correction changes both records or neither.
begin;
do $$ begin
  if to_regprocedure('public.save_delivery_locked(uuid,integer,text,jsonb,text)') is null then
    raise exception 'Apply 008_delivery_billing_lock.sql before 009';
  end if;
end $$;

-- Store packet volume alongside the frozen unit/rate. Pre-009 data has no
-- historical sizes, so initialise delivered packets from the current catalogue.
alter table public.delivery_items add column packet_ml_at_delivery integer check (packet_ml_at_delivery > 0);
update public.delivery_items i set packet_ml_at_delivery = p.packet_ml
  from public.products p where i.product_id=p.id and i.unit='packet'
  and (i.actual_qty > 0 or i.priced_at is not null) and p.packet_ml is not null;

create function public.snapshot_delivery_size() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.unit <> 'packet' or (new.actual_qty=0 and new.priced_at is null) then
    new.packet_ml_at_delivery := null;
  elsif tg_op='UPDATE' and (old.priced_at is not null or old.actual_qty>0) then
    new.packet_ml_at_delivery := old.packet_ml_at_delivery;
  else
    select packet_ml into new.packet_ml_at_delivery from products where id=new.product_id;
  end if;
  return new;
end $$;
revoke all on function public.snapshot_delivery_size() from public, anon, authenticated;
create trigger t_snapshot_size before insert or update on public.delivery_items
  for each row execute function public.snapshot_delivery_size();

-- Keep 008's lock order and 007's pricing. New clients also send the unit and
-- pack size they reviewed, so a catalogue change cannot silently alter litres.
create or replace function public.save_delivery(p_delivery uuid, p_version integer, p_status text, p_items jsonb default '[]', p_message text default null)
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare r delivery_records; v integer;
begin
  select * into r from delivery_records where id=p_delivery;
  if r.id is null or not is_member(r.business_id) then raise exception 'Not allowed'; end if;
  perform 1 from customers where id=r.customer_id for no key update;
  v := save_delivery_locked(p_delivery, p_version, p_status, p_items, p_message);
  if p_status='DELIVERED' then
    if exists (select 1 from jsonb_array_elements(p_items) e
               join delivery_items i on i.delivery_id=p_delivery and i.product_id=(e->>'product_id')::uuid
               where (e ? 'unit' and i.unit is distinct from e->>'unit')
                  or (e ? 'packet_ml' and i.packet_ml_at_delivery is distinct from (e->>'packet_ml')::integer))
    then raise exception 'SIZE_CHANGED'; end if;
  end if;
  return v;
end $$;

-- With no target: undo an accidental delivery or skip. Otherwise move exactly
-- the delivered products to an uncompleted stop, priced for the new customer.
create function public.correct_delivery(
  p_source uuid, p_version integer, p_target uuid default null,
  p_target_version integer default null, p_rates jsonb default '{}'::jsonb,
  p_message text default null
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  src delivery_records; dst delivery_records; member_role text;
  src_customer uuid; dst_customer uuid; biz uuid;
  before_items jsonb; after_items jsonb; old_log whatsapp_logs; move_items jsonb;
begin
  select business_id, customer_id into biz, src_customer from delivery_records where id=p_source;
  select role into member_role from business_members
    where business_id=biz and user_id=auth.uid() and active;
  if member_role is null then raise exception 'Not allowed'; end if;
  if p_target is not null then
    select customer_id into dst_customer from delivery_records
      where id=p_target and business_id=biz;
    if dst_customer is null or dst_customer=src_customer then raise exception 'Invalid destination'; end if;
  end if;

  -- Same customer locks as save_delivery and generate_monthly_bill. Always
  -- acquire both sets in id order, even for two moves in opposite directions.
  perform 1 from customers where id in (src_customer,dst_customer) order by id for no key update;
  perform 1 from delivery_records where id in (p_source,p_target) order by id for update;
  select * into src from delivery_records where id=p_source and customer_id=src_customer and business_id=biz;
  select * into dst from delivery_records where id=p_target and customer_id=dst_customer and business_id=biz;
  if src.id is null or src.version is distinct from p_version or src.status not in ('DELIVERED','CUSTOMER_SKIP')
     or (p_target is not null and (dst.id is null or dst.version is distinct from p_target_version))
  then raise exception 'STALE'; end if;
  if member_role='worker' and
     ((src.worker_id is not null and src.worker_id<>auth.uid()) or (dst.worker_id is not null and dst.worker_id<>auth.uid()))
  then raise exception 'Not allowed: assigned to another worker'; end if;
  if p_target is not null and (src.status<>'DELIVERED' or dst.status<>'PENDING'
     or dst.delivery_date<>src.delivery_date or dst.demo_batch_id is distinct from src.demo_batch_id
     or not exists (select 1 from customers where id=dst_customer and active
       and (paused_from is null or paused_from>src.delivery_date)))
  then raise exception 'Invalid destination'; end if;
  if exists (select 1 from monthly_bills where customer_id in (src_customer,dst_customer)
    and status='ACTIVE' and bill_month=date_trunc('month',src.delivery_date)::date)
  then raise exception 'BILLED'; end if;
  if exists (select 1 from payments p where p.delivery_id in (src.id,dst.id)
     and not exists (select 1 from payment_reversals pr where pr.payment_id=p.id))
  then raise exception 'LINKED_PAYMENT'; end if;

  select coalesce(jsonb_agg(to_jsonb(i) order by product_id),'[]') into before_items
    from delivery_items i where delivery_id=src.id;
  select * into old_log from whatsapp_logs where delivery_id=src.id for update;
  if p_target is not null then
    if nullif(btrim(p_message),'') is null then raise exception 'Missing delivery message'; end if;
    -- The caller can only quote prices, never supply different quantities.
    select jsonb_agg(jsonb_build_object('product_id',product_id,'qty',actual_qty,
             'unit',unit,'packet_ml',packet_ml_at_delivery,'rate',p_rates->>product_id::text)
             order by product_id)
      into move_items from delivery_items where delivery_id=src.id and actual_qty>0;
    if move_items is null or exists(select 1 from jsonb_array_elements(move_items) e where e->>'rate' is null)
    then raise exception 'PRICE_CHANGED'; end if;
    perform save_delivery(dst.id,dst.version,'DELIVERED',move_items,p_message);
    update delivery_records set delivered_at=coalesce(src.delivered_at,delivered_at) where id=dst.id;
  end if;

  -- Preserve original plan quantities, history and skip semantics. Recording a
  -- payment and sending a WhatsApp message are independent manual actions.
  update delivery_items set actual_qty=0, priced_at=null where delivery_id=src.id;
  delete from whatsapp_logs where delivery_id=src.id;
  update delivery_records set status='PENDING', delivered_at=null, marked_by=null,
    updated_at=now(), version=version+1 where id=src.id;
  select coalesce(jsonb_agg(to_jsonb(i) order by product_id),'[]') into after_items
    from delivery_items i where delivery_id=src.id;
  insert into delivery_audit(business_id,delivery_id,user_id,old_values,new_values)
    values (biz,src.id,auth.uid(),
      jsonb_build_object('status',src.status,'items',before_items,'whatsapp',to_jsonb(old_log),
                         'delivered_at',src.delivered_at,'marked_by',src.marked_by),
      jsonb_build_object('status','PENDING','items',after_items,'moved_to',dst.id,
                         'action',case when dst.id is null then 'UNDO' else 'MOVE' end));
end $$;
revoke all on function public.correct_delivery(uuid,integer,uuid,integer,jsonb,text) from public, anon;
grant execute on function public.correct_delivery(uuid,integer,uuid,integer,jsonb,text) to authenticated;
commit;
