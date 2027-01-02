\o /dev/null
select t.as_admin();
insert into auth.users(id,email) values ('a0000000-0000-0000-0000-000000000001','o'),('a0000000-0000-0000-0000-000000000002','w'),('a0000000-0000-0000-0000-000000000003','w2'),('a0000000-0000-0000-0000-000000000004','x');
select t.as_user('a0000000-0000-0000-0000-000000000001'); select create_business('P2','O') as b \gset
select t.as_user('a0000000-0000-0000-0000-000000000004'); select create_business('Other','X') as ob \gset
insert into products(business_id,name,unit,price_paise) values (:'ob','Foreign','packet',100) returning id as foreign \gset
select t.as_admin();
insert into business_members(business_id,user_id,full_name,role) values (:'b','a0000000-0000-0000-0000-000000000002','W','worker'),(:'b','a0000000-0000-0000-0000-000000000003','W2','worker');
insert into products(business_id,name,unit,price_paise) values (:'b','P500','packet',4500) returning id as pk \gset
insert into products(business_id,name,unit,price_paise) values (:'b','Loose','ml',6000) returning id as ml \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle) values (:'b','C','1','1','a','daily') returning id as c \gset
insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,custom_price) values (:'b',:'c',:'pk',2,4000,'2026-01-01',true);
insert into delivery_records(business_id,customer_id,delivery_date,worker_id) values (:'b',:'c','2026-03-01','a0000000-0000-0000-0000-000000000002') returning id as d \gset
create view t.sold as select coalesce(sum(i.actual_qty) filter (where r.status='DELIVERED'),0) q, coalesce(sum(i.actual_qty*i.rate_paise) filter (where r.status='DELIVERED' and i.unit='packet'),0) amt from delivery_items i join delivery_records r on r.id=i.delivery_id where r.id = (select id from delivery_records where delivery_date='2026-03-01' and business_id=(select id from businesses where name='P2'));
grant select on t.sold to authenticated;
select format('[{"product_id":"%s","qty":2}]', :'pk') as one, format('[{"product_id":"%s","qty":3},{"product_id":"%s","qty":500}]', :'pk', :'ml') as two \gset

select t.as_user('a0000000-0000-0000-0000-000000000003');
select t.fails(format('select save_delivery(%L,0,''CUSTOMER_SKIP'')', :'d'), 'another worker', 'other worker blocked');
select t.as_user('a0000000-0000-0000-0000-000000000004');
select t.fails(format('select save_delivery(%L,0,''CUSTOMER_SKIP'')', :'d'), 'Not allowed', 'other business blocked');
select t.as_user('a0000000-0000-0000-0000-000000000002');
select save_delivery(:'d',0,'CUSTOMER_SKIP');
select t.ok((select q=0 from t.sold), 'skip consumes nothing');
select save_delivery(:'d',1,'DELIVERED',:'one','m');
select t.ok((select q=2 and amt=8000 from t.sold), 'skip to delivered at plan price');
select save_delivery(:'d',1,'DELIVERED',:'one','m');
select t.ok((select version=2 from delivery_records where id=:'d') and (select q=2 from t.sold), 'repeat press is a no-op');
select t.fails(format('select save_delivery(%L,1,''DELIVERED'',%L)', :'d', :'two'), 'STALE', 'stale edit rejected');
select t.fails(format('select save_delivery(%L,2,''DELIVERED'',%L)', :'d', format('[{"product_id":"%s","qty":9},{"product_id":"%s","qty":1}]', :'pk', :'foreign')), 'Invalid product', 'foreign product rejected');
select t.ok((select q=2 from t.sold) and (select version=2 from delivery_records where id=:'d'), 'failed save rolls back');
select t.fails(format('select save_delivery(%L,2,''DELIVERED'',%L)', :'d', format('[{"product_id":"%s","qty":-1}]', :'pk')), 'quantity', 'negative quantity rejected');
update delivery_items set actual_qty = 99 where delivery_id = :'d';
update delivery_records set status = 'PENDING' where id = :'d';
select t.ok((select q=2 from t.sold), 'direct updates have no effect');
select t.as_admin(); update products set price_paise=9900 where business_id=:'b';
select t.as_user('a0000000-0000-0000-0000-000000000001');
select save_delivery(:'d',2,'DELIVERED',:'two','m2');
select t.ok((select q=503 and amt=12000 from t.sold), 'edit and multi product: old price kept, no double count');
select t.ok((select rate_paise=9900 from delivery_items where delivery_id=:'d' and product_id=:'ml'), 'new line uses current price');
select t.ok((select count(*)=3 and bool_and(user_id is not null) from delivery_audit where delivery_id=:'d'), 'audit trail');
select save_delivery(:'d',3,'CUSTOMER_SKIP');
select t.ok((select q=0 from t.sold) and not exists(select 1 from whatsapp_logs where delivery_id=:'d'), 'delivered to skip reverses everything');
\o
select 'PHASE 2 SQL CHECKS PASSED';
