begin;
create index payments_for_business on payments(business_id,paid_on,customer_id);
create index pending_delivery_messages on whatsapp_logs(business_id,created_at) where delivery_id is not null and status<>'SENT';
create index route_updates on delivery_records(business_id,delivery_date,updated_at desc);
create index bill_lookup on monthly_bills(customer_id,bill_month) where status='ACTIVE';
create function public.outstanding_balances(p_business uuid) returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with amounts as (
  select customer_id,total_paise::bigint as v from monthly_bills where business_id=p_business and status='ACTIVE'
  union all select customer_id,-amount_paise::bigint from payments p where p.business_id=p_business
  and not exists(select from payment_reversals where payment_id=p.id)
  union all select r.customer_id,case when i.unit='ml' then (i.actual_qty::bigint*i.rate_paise+500)/1000 else i.actual_qty::bigint*i.rate_paise end
  from delivery_records r join delivery_items i on i.delivery_id=r.id join customers c on c.id=r.customer_id
  where r.business_id=p_business and r.status='DELIVERED' and c.billing_cycle='daily'
 ), balances as(select customer_id,greatest(sum(v),0) v from amounts group by customer_id)
 select jsonb_build_object('total',coalesce(sum(v),0),'perCustomer',coalesce(jsonb_object_agg(customer_id,v),'{}'))
 from balances where is_manager(p_business)
$$;
create view active_receipts with(security_invoker=true) as
 select p.business_id,p.id,p.customer_id,p.amount_paise,p.paid_on from payments p
 where not exists(select from payment_reversals where payment_id=p.id);
grant select on active_receipts to authenticated;
revoke all on function outstanding_balances(uuid) from public,anon;
grant execute on function outstanding_balances(uuid) to authenticated;
commit;
