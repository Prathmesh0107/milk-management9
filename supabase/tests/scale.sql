-- Disposable database only, after upgrade.sql.
begin;
set request.jwt.claim.sub='10000000-0000-0000-0000-000000000001';
select create_business('Scale','Owner') as b \gset
insert into products(business_id,name,price_paise,unit,packet_ml) values(:'b','Route milk',4100,'packet',500) returning id as p \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle) select :'b','Synthetic '||n,'0','0','Test','daily' from generate_series(1,2000) n;
insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date)
 select :'b',id,:'p',2,4100,ist_today()-200 from customers where business_id=:'b';
insert into delivery_records(business_id,customer_id,delivery_date,status)
 select :'b',id,ist_today()-n,'DELIVERED' from (select id from customers where business_id=:'b' limit 100) c cross join generate_series(1,183) n;
insert into delivery_items(business_id,delivery_id,product_id,planned_qty,actual_qty,unit,rate_paise)
 select :'b',id,:'p',2,2,'packet',4100 from delivery_records where business_id=:'b';
insert into payments(business_id,customer_id,paid_on,method,amount_paise) select :'b',id,ist_today()-n*30,'cash',4000 from customers cross join generate_series(0,11)n where business_id=:'b';
analyze;
\timing on
select generate_route(:'b',ist_today());
select generate_route(:'b',ist_today());
select 1/((count(*)=2000)::integer) from delivery_records where business_id=:'b' and delivery_date=ist_today();
select 1/((count(*)=2000)::integer) from delivery_items i join delivery_records r on r.id=i.delivery_id where r.business_id=:'b' and r.delivery_date=ist_today();
explain(analyze,buffers) select id,version from delivery_records where business_id=:'b' and delivery_date=ist_today() and updated_at>now()-interval '20 seconds' limit 101;
explain(analyze,buffers) select outstanding_balances(:'b');
rollback;
