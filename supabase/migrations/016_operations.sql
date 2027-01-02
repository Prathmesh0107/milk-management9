begin;
create function public.route_summary(p_business uuid,p_day date) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 if not has_right(p_business,'finance') or p_day is null then raise exception 'Not allowed'; end if;
 with planned as (
 select c.id customer,c.assigned_worker worker,a.product_id,p.name,p.unit,p.packet_ml,a.daily_qty qty
 from customers c join customer_product_plans a on a.customer_id=c.id join products p on p.id=a.product_id
 where c.business_id=p_business and c.active and a.active and p.active and a.start_date<=p_day and (a.end_date is null or a.end_date>=p_day)
 and (c.paused_from is null or p_day<c.paused_from or c.resume_on<=p_day)
 and (c.assigned_worker is null or exists(select from business_members m where m.business_id=p_business and m.user_id=c.assigned_worker and m.active))
 ), forecast as (
 select name,worker,count(distinct customer) customers,sum(case when unit='packet' then qty else 0 end) packets,
 sum(case when unit='ml' then qty::bigint else packet_ml::bigint*qty end) ml,
 count(*) filter(where unit='packet' and packet_ml is null) unknown
 from planned group by name,worker
 ), stops as (
 select * from delivery_records where business_id=p_business and delivery_date=p_day
 ), sales as (
 select coalesce(i.name_at_delivery,p.name) name,r.worker_id worker,i.product_id,i.unit,i.packet_ml_at_delivery size,
 sum(i.actual_qty) qty,sum(case when i.unit='packet' then i.actual_qty::bigint*i.packet_ml_at_delivery else i.actual_qty end) ml,
 sum(case when i.unit='packet' then i.actual_qty::bigint*i.rate_paise else (i.actual_qty::bigint*i.rate_paise+500)/1000 end) amount
 from stops r join delivery_items i on i.delivery_id=r.id join products p on p.id=i.product_id
 where r.status='DELIVERED' and i.actual_qty>0 group by 1,2,3,4,5
 ), stock as (
 select product_id,sum(opening_qty) opening,sum(loaded_qty) loaded,sum(wastage_qty) waste from stock_entries
 where business_id=p_business and entry_date=p_day group by product_id
 ), sold as (select product_id,sum(qty) delivered from sales group by product_id),
 balances as (
 select p.name,p.unit,s.opening,s.loaded,s.waste,coalesce(v.delivered,0) delivered,s.opening+s.loaded-s.waste-coalesce(v.delivered,0) remaining
 from products p left join stock s on s.product_id=p.id left join sold v on v.product_id=p.id
 where p.business_id=p_business and (s.product_id is not null or v.product_id is not null)
 ), totals as (
 select worker_id worker,count(*) filter(where status='DELIVERED') completed,count(*) filter(where status='PENDING') pending,
 count(*) filter(where status in ('CUSTOMER_SKIP','ABSENT','NOT_VISITED')) skipped
 from stops group by worker_id
 )
 select jsonb_build_object(
 'expected',(select count(distinct customer) from planned),
 'forecast',coalesce((select jsonb_agg(f order by name) from forecast f),'[]'),
 'workers',coalesce((select jsonb_object_agg(user_id,full_name) from business_members where business_id=p_business),'{}'),
 'stops',coalesce((select jsonb_agg(x) from totals x),'[]'),
 'sales',coalesce((select jsonb_agg(x order by name) from sales x),'[]'),
 'stock',coalesce((select jsonb_agg(x order by name) from balances x),'[]'),
 'collected',(select coalesce(sum(amount_paise),0) from active_receipts where business_id=p_business and paid_on=p_day),
 'corrections',(select count(*) from delivery_audit a join stops s on s.id=a.delivery_id where a.old_values->>'status'<>'PENDING')
 ) into result;
 return result;
end $$;
revoke all on function route_summary(uuid,date) from public,anon;
grant execute on function route_summary(uuid,date) to authenticated;

-- Each opening is a separate event. It never implies a sent message.
create table reminder_events(id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses,
 customer_id uuid not null references customers on delete cascade, balance_paise bigint not null check(balance_paise>0),
 opened_by uuid not null default auth.uid(),opened_at timestamptz not null default now());
alter table reminder_events enable row level security;
revoke all on reminder_events from anon,public,authenticated;
grant select on reminder_events to authenticated;
grant insert(business_id,customer_id,balance_paise) on reminder_events to authenticated;
create policy reminders on reminder_events for all to authenticated using(has_right(business_id,'finance'))
 with check(has_right(business_id,'finance') and opened_by=auth.uid());
create trigger reminder_tenant before insert on reminder_events for each row execute function check_same_business('customer_id');
create index reminder_history on reminder_events(customer_id,opened_at desc);
create trigger activity_customer after update of assigned_worker,paused_from,resume_on,route_order on customers for each row execute function activity_record();
-- Preserve correction reasons for manual undo / move without changing the original delivery audit.
alter function correct_delivery(uuid,int,uuid,int,jsonb,text) rename to correct_pair;
revoke all on function correct_pair(uuid,int,uuid,int,jsonb,text) from public,anon,authenticated;
create function public.correct_delivery(p_source uuid,p_version int,p_target uuid default null,p_target_version int default null,
 p_rates jsonb default '{}',p_message text default null,p_reason text default null) returns jsonb
 language plpgsql security definer set search_path=public,pg_temp as $$
declare resp jsonb; r delivery_records;
begin
 select * into r from delivery_records where id=p_source;
 if not found or not can_visit(r.business_id,r.customer_id) then raise exception 'Not allowed'; end if;
 resp:=correct_pair(p_source,p_version,p_target,p_target_version,p_rates,p_message);
 insert into activity_log(business_id,actor,entity,action,customer_id,source,reason,before_value,after_value)
 values(r.business_id,auth.uid(),'correction',case when p_target is null then 'undo' else 'move' end,r.customer_id,'manual',
 nullif(trim(p_reason),''),to_jsonb(r),jsonb_build_object('destination',p_target,'version',p_version+1));
 return resp;
end $$;
revoke all on function correct_delivery(uuid,int,uuid,int,jsonb,text,text) from public,anon;
grant execute on function correct_delivery(uuid,int,uuid,int,jsonb,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
