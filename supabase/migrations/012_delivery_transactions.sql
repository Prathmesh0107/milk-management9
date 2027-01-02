begin;
alter table stock_entries add column approved_by uuid, add column approved_at timestamptz;
create table activity_log(
 id bigint generated always as identity primary key,business_id uuid not null,actor uuid,at_time timestamptz not null default clock_timestamp(),
 entity text not null,action text not null,customer_id uuid,source text,reason text,before_value jsonb,after_value jsonb);
alter table activity_log enable row level security;
revoke all on activity_log from public,anon,authenticated;
grant select on activity_log to authenticated;
create policy history_read on activity_log for select to authenticated using(is_manager(business_id));
create index history_by_day on activity_log(business_id,at_time desc);
create function public.activity_record() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v jsonb:=to_jsonb(new); prev jsonb:=to_jsonb(old);
begin
 insert into activity_log(business_id,actor,entity,action,customer_id,source,reason,before_value,after_value)
 values(new.business_id,auth.uid(),tg_table_name,tg_op,case when tg_table_name='customers' then new.id::text::uuid else (v->>'customer_id')::uuid end,
 coalesce(nullif(current_setting('milk.source',true),''),'manual'),coalesce(nullif(current_setting('milk.reason',true),''),v->>'reason',v->>'void_reason',v->>'notes'),
 prev,v);
 return null;
end $$;
do $$ declare t text; begin
 foreach t in array array['customer_product_plans','product_price_history','payment_reversals','monthly_bills','stock_entries','delivery_records','delivery_audit'] loop
 execute format('create trigger activity after %s on %I for each row execute function activity_record()',case when t='delivery_records' then 'update' else 'insert or update' end,t);
 end loop;
end $$;

-- One stock lock per business day, shared by allocation changes and sales. Stock is derived, never decremented twice.
create function public.stock_lock(b uuid,d date) returns void language sql volatile as $$
 select pg_advisory_xact_lock(hashtext(b::text),d-date '2000-01-01')
$$;
create function public.stock_check(b uuid,d date,p uuid,w uuid) returns bigint
language plpgsql security definer set search_path=public,pg_temp as $$
declare s stock_entries; sold bigint; remaining bigint;
begin
 select * into s from stock_entries where business_id=b and entry_date=d and product_id=p
 and (worker_id=w or worker_id is null) order by worker_id nulls last limit 1;
 if not found then
  if exists(select from businesses where id=b and require_stock)
   or exists(select from stock_entries where business_id=b and entry_date=d and product_id=p)
  then raise exception 'Stock missing for this worker and day'; end if;
  return null;
 end if;
 select coalesce(sum(i.actual_qty),0) into sold from delivery_items i join delivery_records r on r.id=i.delivery_id
 where i.product_id=p and r.business_id=b and r.delivery_date=d and r.status='DELIVERED' and i.actual_qty>0
 and (r.worker_id=s.worker_id or (s.worker_id is null and not exists
 (select from stock_entries x where x.business_id=b and x.product_id=p and x.entry_date=d and x.worker_id=r.worker_id)));
 remaining:=s.opening_qty::bigint+s.loaded_qty-s.wastage_qty-sold;
 if remaining<0 and not(s.approved_negative and s.approved_by is not null and s.approved_at is not null)
 then raise exception 'Insufficient stock. Ask the owner to review the allocation.'; end if;
 return remaining;
end $$;
create function public.allocate_stock() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare w uuid;
begin
 if tg_when='BEFORE' then
  if tg_op='UPDATE' and (new.business_id,new.entry_date,new.worker_id,new.product_id) is distinct from
   (old.business_id,old.entry_date,old.worker_id,old.product_id) then raise exception 'Allocation identity cannot change'; end if;
  perform stock_lock(new.business_id,new.entry_date);
  if new.worker_id is not null and not exists(select from business_members where business_id=new.business_id and user_id=new.worker_id and active)
   then raise exception 'Invalid worker'; end if;
  if new.approved_negative then
   if not is_owner(new.business_id) or nullif(trim(new.notes),'') is null then raise exception 'Owner approval and a reason in Notes are required'; end if;
   new.approved_by:=auth.uid(); new.approved_at:=clock_timestamp();
  else new.approved_by:=null; new.approved_at:=null; end if;
  return new;
 end if;
 perform stock_check(new.business_id,new.entry_date,new.product_id,new.worker_id);
 -- Re-evaluate any sales already charged against the shared pool.
 for w in select distinct r.worker_id from delivery_records r join delivery_items i on i.delivery_id=r.id
 where r.business_id=new.business_id and r.delivery_date=new.entry_date and r.status='DELIVERED' and i.product_id=new.product_id and i.actual_qty>0 loop
 perform stock_check(new.business_id,new.entry_date,new.product_id,w);
 end loop;
 return null;
end $$;
create trigger allocation_guard before insert or update on stock_entries for each row execute function allocate_stock();
create trigger allocation_check after insert or update on stock_entries for each row execute function allocate_stock();
revoke all on function stock_check(uuid,date,uuid,uuid),stock_lock(uuid,date),allocate_stock(),activity_record() from public,anon,authenticated;

-- Preserve 007 price locks and idempotency. Only the single effective period can supply a special rate.
create or replace function public.save_delivery_locked(p_delivery uuid, p_version integer, p_status text, p_items jsonb default '[]', p_message text default null)
returns integer language plpgsql security definer set search_path = public,pg_temp as $$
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
       or not p.active then raise exception 'Invalid product'; end if;
    select case when custom_price then price_paise end into rate from customer_product_plans
      where customer_id = r.customer_id and product_id = p.id and active and start_date <= r.delivery_date and (end_date is null or end_date >= r.delivery_date)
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
-- Clients receive the actual row, including delivery-time facts and WhatsApp state.
create function public.route_row(d uuid) returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 select to_jsonb(r)||jsonb_build_object('customers',jsonb_build_object('name',c.name,'area',c.area,'address',c.address,'phone',c.phone,
 'whatsapp',c.whatsapp,'language',c.language,'active',c.active,'paused_from',c.paused_from,'resume_on',c.resume_on,'instructions',c.instructions,
 'assigned_worker',c.assigned_worker,'route_order',c.route_order),
 'delivery_items',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('products',jsonb_build_object('name',coalesce(i.name_at_delivery,p.name))))
 from delivery_items i join products p on p.id=i.product_id where i.delivery_id=d),'[]'::jsonb),
 'whatsapp_logs',(select jsonb_build_object('id',id,'message',message,'status',status) from whatsapp_logs where delivery_id=d))
 from delivery_records r join customers c on c.id=r.customer_id where r.id=d
$$;
alter function save_delivery(uuid,int,text,jsonb,text) rename to commit_checked;
revoke all on function commit_checked(uuid,int,text,jsonb,text) from public,anon,authenticated;

create function public.save_delivery(p_delivery uuid,p_version int,p_status text,p_items jsonb default '[]',p_message text default null,
 p_mode text default 'regular',p_source text default 'manual',p_expected jsonb default null,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r delivery_records; c customers; prior jsonb; actual jsonb; changed integer; it record; remain jsonb:='{}'; manager boolean;
begin
 select * into r from delivery_records where id=p_delivery;
 if not found or not is_member(r.business_id) then raise exception 'Not allowed'; end if;
 manager:=is_manager(r.business_id);
 select * into c from customers where id=r.customer_id for no key update;
 select * into r from delivery_records where id=p_delivery for update;
 if not found or (not manager and r.worker_id is not null and r.worker_id<>auth.uid()) then raise exception 'Not allowed'; end if;
 if p_source is null or p_source not in ('manual','voice','offline','move') or p_mode is null or p_mode not in ('regular','once','edit') then raise exception 'Invalid delivery mode'; end if;
 if r.status='DELIVERED' and p_mode<>'edit' then
  return jsonb_build_object('outcome','already','version',r.version,'row',route_row(r.id)); end if;
 if r.version is distinct from p_version or (p_mode='edit' and r.status='PENDING') then raise exception 'STALE'; end if;
 if p_source='voice' and (r.status<>'PENDING' or p_status<>'DELIVERED' or p_mode<>'regular' or r.delivery_date<>ist_today()) then raise exception 'STALE'; end if;
 if p_mode='once' and not manager then raise exception 'Only a manager can approve a one-time delivery'; end if;
 if r.status<>'DELIVERED' and p_status='DELIVERED' then
  if not c.active then raise exception 'Customer inactive'; end if;
  if c.paused_from<=r.delivery_date and (c.resume_on is null or r.delivery_date<c.resume_on) then raise exception 'Customer paused'; end if;
  if c.assigned_worker is distinct from r.worker_id or (r.worker_id is not null and not exists(select from business_members
   where business_id=r.business_id and user_id=r.worker_id and active)) then raise exception 'Worker changed. Refresh the route.'; end if;
  if p_mode<>'once' then
   select coalesce(jsonb_object_agg(product_id,daily_qty),'{}') into actual from customer_product_plans
    where customer_id=c.id and active and start_date<=r.delivery_date and (end_date is null or end_date>=r.delivery_date);
   if actual='{}' or (p_expected is not null and p_expected<>actual) or exists(select from jsonb_object_keys(actual) k
      where not exists(select from jsonb_array_elements(p_items) i where i->>'product_id'=k))
     or exists(select from jsonb_array_elements(p_items) i where not(actual ? (i->>'product_id')))
   then raise exception 'Plan changed or incomplete. Review all products or explicitly choose a one-time delivery.'; end if;
  end if;
 end if;
 if r.status='DELIVERED' and exists(select from payments a where delivery_id=r.id and not exists(select from payment_reversals where payment_id=a.id))
  then raise exception 'LINKED_PAYMENT'; end if;
 perform set_config('milk.source',p_source,true);
 perform set_config('milk.reason',coalesce(nullif(trim(p_reason),''),p_mode),true);
 perform stock_lock(r.business_id,r.delivery_date);
 select coalesce(jsonb_object_agg(product_id,actual_qty),'{}') into prior from delivery_items where delivery_id=r.id;
 changed:=commit_checked(p_delivery,p_version,p_status,p_items,p_message);
 for it in select * from delivery_items where delivery_id=r.id and actual_qty>coalesce((prior->>product_id::text)::integer,0) loop
  remain:=remain||jsonb_build_object(it.product_id,stock_check(r.business_id,r.delivery_date,it.product_id,r.worker_id));
 end loop;
 return jsonb_build_object('outcome',case when changed=r.version then 'already' else 'saved' end,'version',changed,'row',route_row(r.id),'remaining',remain);
end $$;
drop function correct_delivery(uuid,int,uuid,int,jsonb,text);
create function public.correct_delivery(
  p_source uuid, p_version integer, p_target uuid default null,
  p_target_version integer default null, p_rates jsonb default '{}'::jsonb,
  p_message text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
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
       and (paused_from is null or paused_from>src.delivery_date or resume_on<=src.delivery_date)))
  then raise exception 'Invalid destination'; end if;
  if exists (select 1 from monthly_bills where customer_id in (src_customer,dst_customer)
    and status='ACTIVE' and bill_month=date_trunc('month',src.delivery_date)::date)
  then raise exception 'BILLED'; end if;
  if exists (select 1 from payments p where p.delivery_id in (src.id,dst.id)
     and not exists (select 1 from payment_reversals pr where pr.payment_id=p.id))
  then raise exception 'LINKED_PAYMENT'; end if;

  perform set_config('milk.source','manual',true);
  perform set_config('milk.reason',case when p_target is null then 'undo' else 'move' end,true);
  perform stock_lock(biz,src.delivery_date);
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
    perform stock_lock(biz,src.delivery_date);
    -- Restore first so a move within the same pool consumes no additional packet. Errors roll back both stops.
    update delivery_items set actual_qty=0, priced_at=null where delivery_id=src.id;
    perform save_delivery(dst.id,dst.version,'DELIVERED',move_items,p_message,case when is_manager(biz) then 'once' else 'regular' end,'move');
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
  return jsonb_build_object('outcome','saved','row',route_row(src.id),'target',route_row(dst.id));
end $$;
revoke all on function save_delivery(uuid,int,text,jsonb,text,text,text,jsonb,text),correct_delivery(uuid,int,uuid,int,jsonb,text),route_row(uuid) from public,anon;
grant execute on function save_delivery(uuid,int,text,jsonb,text,text,text,jsonb,text),correct_delivery(uuid,int,uuid,int,jsonb,text),route_row(uuid) to authenticated;
-- 010 registration already checks membership. Keep direct delivery inserts private.
alter function register_route_customer(uuid,jsonb,uuid,int,date,date,int) security definer;
revoke insert,update,delete on delivery_items,delivery_records from authenticated,anon;
commit;
