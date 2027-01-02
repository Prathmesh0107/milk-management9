-- Optional, read-only. Run in the owner's Supabase SQL editor.
-- For a past route replace the date expression with e.g. date '2026-12-30'.
-- Results contain customer names. Keep them private.
with day as (select (now() at time zone 'Asia/Kolkata')::date as dt),
route as (
 select b.name as business, c.name as customer, c.area, c.active, c.paused_from,
        day.dt, r.status, r.id as delivery_id, r.demo_batch_id is distinct from c.demo_batch_id as wrong_batch,
        a.plans, a.valid_count, a.mixed, i.saved_lines, i.usable_lines, i.mixed as mixed_items
 from public.customers c join public.businesses b on b.id=c.business_id cross join day
 left join public.delivery_records r on r.customer_id=c.id and r.business_id=b.id and r.delivery_date=day.dt
 cross join lateral (
   select string_agg(p.name || ' × ' || l.daily_qty || ' ' || p.unit ||
                  case when p.active then '' else ' (inactive)' end, ', ' order by p.name) as plans,
          count(distinct p.id) filter(where p.active) as valid_count,
          bool_or(p.demo_batch_id is distinct from c.demo_batch_id) as mixed
   from public.customer_product_plans l join public.products p on l.product_id=p.id and p.business_id=b.id
   where l.customer_id=c.id and l.business_id=b.id and l.active
     and l.start_date<=day.dt and (l.end_date is null or l.end_date>=day.dt)
 ) a
 cross join lateral (
   select string_agg(p.name || ' (planned ' || j.planned_qty || ', delivered ' || j.actual_qty || ' ' || j.unit || ')', ', ' order by p.name) as saved_lines,
          count(*) filter(where p.active and j.planned_qty>0) as usable_lines,
          bool_or(j.planned_qty>0 and (p.demo_batch_id is distinct from c.demo_batch_id or p.unit<>j.unit)) as mixed
   from public.delivery_items j join public.products p on p.id=j.product_id and p.business_id=b.id
   where j.delivery_id=r.id and j.business_id=b.id
 ) i
)
select business, dt, customer, area, coalesce(status,'MISSING') as delivery_status, plans, saved_lines,
 case when status='DELIVERED' then 'Already delivered'
      when not active or paused_from<=dt then 'Customer inactive or paused'
      when status<>'PENDING' then 'Review delivery status'
      when mixed or (delivery_id is not null and wrong_batch) or (plans is null and mixed_items) then 'Review product and demo batch'
      when plans is not null and valid_count=0 then 'Only inactive products on plan'
      when delivery_id is null and plans is null then 'No effective plan or delivery'
      when delivery_id is null then 'Generate the delivery list'
      when coalesce(case when plans is null then usable_lines else valid_count end,0)=0 then 'No active planned item'
      when (case when plans is null then usable_lines else valid_count end)>1 then 'Several products, review manually'
      else 'One active planned product' end as plan_check
from route order by business, customer, area;
