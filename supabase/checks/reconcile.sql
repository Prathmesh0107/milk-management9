-- Read-only on 010 and 017. Save a private copy before and after, while writes are paused.
select business_id,count(*) customers from customers group by 1 order by 1;
select business_id,count(*) plans,count(*) filter(where custom_price) special_plans
from customer_product_plans group by 1 order by 1;
select business_id,status,count(*) stops from delivery_records group by 1,2 order by 1,2;
select i.business_id,i.unit,count(*) lines,sum(actual_qty) quantity,
 sum(case when i.unit='packet' then i.actual_qty::bigint*i.rate_paise
 else (i.actual_qty::bigint*i.rate_paise+500)/1000 end) sales_paise
from delivery_items i join delivery_records d on d.id=i.delivery_id
where d.status='DELIVERED' and actual_qty>0 group by 1,2 order by 1,2;
select business_id,status,count(*) bills,sum(total_paise) billed_paise from monthly_bills group by 1,2 order by 1,2;
select business_id,count(*) payments,sum(amount_paise) received_paise from payments p
where not exists(select 1 from payment_reversals r where r.payment_id=p.id) group by 1 order by 1;
select business_id,product_id,count(*) allocations,sum(opening_qty+loaded_qty-wastage_qty) available
from stock_entries group by 1,2 order by 1,2;
