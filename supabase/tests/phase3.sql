\o /dev/null
select t.as_admin();
insert into auth.users(id,email) values ('b0000000-0000-0000-0000-000000000001','o'),('b0000000-0000-0000-0000-000000000002','w');
select t.as_user('b0000000-0000-0000-0000-000000000001'); select create_business('P3','O') as b \gset
insert into products(business_id,name,unit,price_paise) values (:'b','Milk500','packet',4500) returning id as p \gset
select t.as_admin();
insert into business_members(business_id,user_id,full_name,role) values (:'b','b0000000-0000-0000-0000-000000000002','W','worker');
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle,billing_method) values (:'b','Rahul','1','1','a','monthly','actual') returning id as c \gset
insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date) values (:'b',:'c',:'p',2,4000,'2025-01-01');  -- legacy copied price
insert into delivery_records(business_id,customer_id,delivery_date) select :'b',:'c',d::date from generate_series('2025-12-01'::date,'2025-12-31','1 day') d;
insert into delivery_items(business_id,delivery_id,product_id,planned_qty,rate_paise,unit) select :'b',id,:'p',2,4000,'packet' from delivery_records where customer_id=:'c';
create table t.d as select id, extract(day from delivery_date)::int n from delivery_records where customer_id=:'c'; grant select on t.d to authenticated;
select format('[{"product_id":"%s","qty":2}]',:'p') as two, format('[{"product_id":"%s","qty":3}]',:'p') as three \gset
select t.as_user('b0000000-0000-0000-0000-000000000001');
select t.ok((select count(*)=1 and min(price_paise)=4500 from product_price_history where product_id=:'p'), 'history seeded');
select save_delivery(id,0,'DELIVERED',:'two') from t.d where n<=10;
select save_delivery(id,0,'CUSTOMER_SKIP') from t.d where n=31;
select t.ok((select min(rate_paise)=4500 and max(rate_paise)=4500 from delivery_items where actual_qty>0 and delivery_id in (select id from t.d)), 'old plan price does not override product price');
select t.as_user('b0000000-0000-0000-0000-000000000002');
select t.fails(format('select set_product_price(%L,1)',:'p'), 'Not allowed', 'worker cannot set price');
update products set price_paise=1 where id=:'p';
select t.fails(format('insert into product_price_history(business_id,product_id,price_paise) values (%L,%L,1)',:'b',:'p'), 'permission denied', 'history not writable');
update delivery_items set rate_paise=1 where delivery_id in (select id from t.d);
select t.ok((select price_paise=4500 from products where id=:'p') and not exists(select 1 from delivery_items where rate_paise=1), 'direct writes ignored');
select t.as_user('a0000000-0000-0000-0000-000000000004');
select t.fails(format('select set_product_price(%L,1)',:'p'), 'Not allowed', 'other business cannot set price');
select t.ok(not exists(select 1 from product_price_history where product_id=:'p'), 'history isolated');
select t.as_user('b0000000-0000-0000-0000-000000000001');
select set_product_price(:'p',4700,'first'); select set_product_price(:'p',5000,'second');
select t.ok((select count(*)=3 and count(distinct effective_at)=3 from product_price_history where product_id=:'p'), 'two changes same day');
select t.fails(format('select set_product_price(%L,0)',:'p'), 'Invalid price', 'bad price rejected');
select t.fails(format('select save_delivery(id,0,''DELIVERED'',%L) from t.d where n=11', format('[{"product_id":"%s","qty":2,"rate":4500}]',:'p')), 'PRICE_CHANGED', 'stale preview rejected');
select t.ok((select status='PENDING' and version=0 from delivery_records where id=(select id from t.d where n=11)), 'rejected save leaves nothing');
select save_delivery(id,0,'DELIVERED',:'two') from t.d where n between 11 and 30;
select save_delivery(id,1,'DELIVERED',:'two') from t.d where n=31;
select t.ok((select bool_and(rate_paise=5000) from delivery_items where delivery_id in (select id from t.d where n>10)), 'pending and skipped use new price');
select t.ok((preview_monthly_bill(:'c',2025,12)->>'total_paise')::int = 300000, 'preview 10x45 + 21x50 = 3000');
select save_delivery(id,1,'DELIVERED',:'three') from t.d where n=1;
select t.ok((select rate_paise=4500 and actual_qty=3 from delivery_items where delivery_id=(select id from t.d where n=1)), 'quantity edit keeps price');
select generate_monthly_bill(:'c',2025,12);
select id as bill, total_paise as total from monthly_bills where customer_id=:'c' and status='ACTIVE' \gset
select set_product_price(:'p',5500);
select t.ok((select :total = 304500 and total_paise=304500 from monthly_bills where id=:'bill'), 'invoice frozen');
select t.fails(format('select save_delivery(id,2,''DELIVERED'',%L) from t.d where n=1', :'two'), 'BILLED', 'billed month locked');
select void_monthly_bill(:'bill','correction');
select save_delivery(id,2,'DELIVERED',:'two') from t.d where n=1;
select generate_monthly_bill(:'c',2025,12);
select t.ok((select total_paise=300000 from monthly_bills where customer_id=:'c' and status='ACTIVE'), 'void and reissue uses original rates');
-- explicit special price
insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,custom_price) values (:'b',:'c',:'p',2,4200,'2026-01-01',true);
insert into delivery_records(business_id,customer_id,delivery_date) values (:'b',:'c','2026-01-05') returning id as s \gset
select save_delivery(:'s',0,'DELIVERED',:'two');
select t.ok((select rate_paise=4200 from delivery_items where delivery_id=:'s'), 'explicit special price applies');
\o
select 'PHASE 3 SQL CHECKS PASSED';
