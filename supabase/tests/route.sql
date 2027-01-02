select t.as_admin();
insert into auth.users(id) values ('ab012345-1111-1111-1111-111111111111');
select t.as_user('ab012345-1111-1111-1111-111111111111');
select create_business('Route','Owner') as b \gset
insert into products(business_id,name,unit,packet_ml,price_paise) values(:'b','Gokul','packet',500,4100) returning id as p \gset
select (now() at time zone 'Asia/Kolkata')::date as d, '{"name":"Yogesh Raut","voice_alias":"Yogi","address":"road","phone":"123","whatsapp":"123","billing_cycle":"monthly"}' as j \gset
select register_route_customer(:'b',:'j',:'p',2,:'d',null,null) as c \gset
select t.ok((select voice_alias='Yogi' from customers where id=:'c'),'route alias');
select id as r from delivery_records where customer_id=:'c' and delivery_date=:'d' and status='PENDING' \gset
select t.ok((select planned_qty=2 and actual_qty=0 from delivery_items where delivery_id=:'r'),'pending route');
select save_delivery(:'r',0,'DELIVERED',jsonb_build_array(jsonb_build_object('product_id',:'p','qty',3,'rate',4100)));
select t.ok((select actual_qty=3 and planned_qty=2 from delivery_items where delivery_id=:'r') and (select daily_qty=2 from customer_product_plans where customer_id=:'c'),'one day override');
select register_route_customer(:'b',:'j',:'p',2,:'d'::date+1,null,null) as f \gset
select t.ok(not exists(select from delivery_records where customer_id=:'f'),'future start');
select t.fails(format('select register_route_customer(%L,%L,%L,0,current_date,null,null)',:'b',:'j',:'p'),'Invalid plan','zero quantity');
select t.as_user('b0000000-0000-0000-0000-000000000002');
select t.fails(format('select register_route_customer(%L,%L,%L,2,current_date,null,null)',:'b',:'j',:'p'),'Not allowed','foreign worker');

-- A customer registered first, then given a plan. Ensure the voice route can
-- prepare a pending stop under normal permissions and never reset a saved one.
select t.as_user('ab012345-1111-1111-1111-111111111111');
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle)
 values(:'b','Voice Test Customer','124','124','road','daily') returning id as late_customer \gset
insert into customer_product_plans(business_id,customer_id,product_id,price_paise,daily_qty,start_date)
 values(:'b',:'late_customer',:'p',4100,2,:'d');
insert into delivery_records(business_id,customer_id,delivery_date,worker_id)
 values(:'b',:'late_customer',:'d',null) on conflict(business_id,customer_id,delivery_date) do nothing returning id as late_stop \gset
select save_delivery(:'late_stop',0,'DELIVERED',jsonb_build_array(jsonb_build_object('product_id',:'p','qty',2,'rate',4100,'packet_ml',500,'unit','packet')));
insert into delivery_records(business_id,customer_id,delivery_date,worker_id)
 values(:'b',:'late_customer',:'d',null) on conflict(business_id,customer_id,delivery_date) do nothing;
select t.ok((select status='DELIVERED' and version=1 from delivery_records where id=:'late_stop')
 and (select actual_qty=2 and rate_paise=4100 from delivery_items where delivery_id=:'late_stop'),
 'later plan can be delivered once, duplicate stop creation is harmless');
