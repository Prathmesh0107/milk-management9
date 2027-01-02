-- Run as the database administrator. Store the results privately with your backup.
select a.business_id,a.customer_id,a.product_id,a.id as first_id,a.start_date,a.end_date,
 a.custom_price,a.price_paise,b.id as second_id,b.start_date,b.end_date,b.custom_price,b.price_paise
from customer_product_plans a join customer_product_plans b on a.customer_id=b.customer_id
 and a.product_id=b.product_id and a.id<b.id where a.active and b.active
 and a.start_date<=coalesce(b.end_date,'infinity') and b.start_date<=coalesce(a.end_date,'infinity');
select business_id,id from customer_product_plans where active and end_date<start_date;
select business_id,product_id,entry_date,worker_id,array_agg(id),sum(loaded_qty)
from stock_entries group by 1,2,3,4 having count(*)>1;
select s.business_id,s.id from stock_entries s join products p on p.id=s.product_id where s.business_id<>p.business_id;
select a.business_id,a.id from customer_product_plans a join products p on p.id=a.product_id where p.business_id<>a.business_id;
-- Informational. Do not populate unknown sizes from today's catalogue.
select business_id,count(*) as unknown_sizes from delivery_items where unit='packet' and actual_qty>0 and packet_ml_at_delivery is null group by 1;
select business_id,id,entry_date,product_id from stock_entries where approved_negative;
