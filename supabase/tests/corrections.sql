-- Run after stage5.sql (uses t.as_user, t.fails, t.ok).
\o /dev/null
select t.as_admin();
select count(*) start_n from t.log \gset
select '11111111-1111-1111-1111-111111111111' as owner_id, '22222222-2222-2222-2222-222222222222' as worker_id \gset
select t.as_user(:'owner_id');
select create_business('Correction tests','Owner') as b \gset
insert into business_members(business_id,user_id,full_name,role) values (:'b',:'worker_id','Driver','worker');
insert into products(business_id,name,unit,packet_ml,price_paise) values (:'b','Cow','packet',500,3000) returning id as pk \gset
insert into products(business_id,name,unit,price_paise) values (:'b','Buffalo','ml',8000) returning id as ml \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle) values (:'b','Original','1','1','One','monthly') returning id as c1 \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle) values (:'b','Recipient','2','2','Two','monthly') returning id as c2 \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle) values (:'b','Third','3','3','Three','daily') returning id as c3 \gset
insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,custom_price)
  values (:'b',:'c2',:'pk',1,2500,'2025-01-01',true);
insert into delivery_records(business_id,customer_id,delivery_date) values (:'b',:'c1','2025-03-12') returning id as a \gset
insert into delivery_records(business_id,customer_id,delivery_date,worker_id) values (:'b',:'c2','2025-03-12',:'owner_id') returning id as d \gset
insert into delivery_records(business_id,customer_id,delivery_date) values (:'b',:'c3','2025-03-12') returning id as e \gset
insert into delivery_records(business_id,customer_id,delivery_date) values (:'b',:'c3','2025-03-13') returning id as f \gset
insert into delivery_items(business_id,delivery_id,product_id,planned_qty,unit,rate_paise) values
  (:'b',:'a',:'pk',3,'packet',3000),(:'b',:'d',:'pk',1,'packet',3000);
select format('[{"product_id":"%s","qty":4,"unit":"packet","packet_ml":500,"rate":3000},{"product_id":"%s","qty":750,"unit":"ml","packet_ml":null,"rate":8000}]',:'pk',:'ml') as lines,
  jsonb_build_object(:'pk',2500,:'ml',8000) rates \gset
select t.fails(format('select save_delivery(%L,0,''DELIVERED'',%L)',:'a',replace(:'lines','500','1000')),'SIZE_CHANGED','wrong pack size rolls back');
select save_delivery(:'a',0,'DELIVERED',:'lines','original');
select delivered_at as stamp from delivery_records where id=:'a' \gset
update whatsapp_logs set status='SENT' where delivery_id=:'a';
select t.ok((select packet_ml_at_delivery=500 from delivery_items where delivery_id=:'a' and product_id=:'pk'),'packet size frozen');
select t.as_user('33333333-3333-3333-3333-333333333333');
select t.fails(format('select correct_delivery(%L,1)',:'a'),'Not allowed','outside business blocked');
select t.as_user(:'worker_id');
select t.fails(format('select correct_delivery(%L,1,%L,0,%L,''new'')',:'a',:'d',:'rates'),'another worker','worker cannot move into another route');
select t.fails(format('select correct_delivery(%L,1)',:'d'),'STALE|another worker','worker cannot undo another route');
select t.as_user(:'owner_id');
select t.fails(format('select correct_delivery(%L,0)',:'a'),'STALE','stale undo blocked');
select t.fails(format('select correct_delivery(%L,1,%L,1,%L,''new'')',:'a',:'d',:'rates'),'STALE','stale target blocked');
select t.fails(format('select correct_delivery(%L,1,%L,0,%L,''new'')',:'a',:'f',:'rates'),'Invalid destination','different date blocked');
select t.fails(format('select correct_delivery(%L,1,%L,0,%L,''new'')',:'a',:'d',replace(:'rates','2500','2100')),'PRICE_CHANGED','changed target rate rejected');
select t.ok((select version=1 and status='DELIVERED' from delivery_records where id=:'a') and
  (select version=0 and status='PENDING' from delivery_records where id=:'d') and
  (select status='SENT' from whatsapp_logs where delivery_id=:'a'),'failed move preserves both records and WhatsApp');
select correct_delivery(:'a',1,:'d',0,:'rates','recipient');
select t.ok((select status='PENDING' and version=2 and delivered_at is null from delivery_records where id=:'a')
  and (select planned_qty=3 and actual_qty=0 and priced_at is null from delivery_items where delivery_id=:'a' and product_id=:'pk'),'source pending with original plan');
select t.ok((select status='DELIVERED' and version=1 and delivered_at=:'stamp' from delivery_records where id=:'d')
  and (select rate_paise=2500 and planned_qty=1 and actual_qty=4 and packet_ml_at_delivery=500 from delivery_items where delivery_id=:'d' and product_id=:'pk'),'destination retains timestamp and plan, uses special rate');
select t.ok((select sum(actual_qty) filter(where unit='ml')=750 and sum(actual_qty) filter(where unit='packet')=4 from delivery_items where business_id=:'b'),'net stock unchanged, multi product');
select t.ok(not exists(select 1 from whatsapp_logs where delivery_id=:'a')
  and (select status='PENDING' and message='recipient' and customer_id=:'c2' from whatsapp_logs where delivery_id=:'d'),'new WhatsApp message pending');
select t.ok(exists(select 1 from delivery_audit where delivery_id=:'a' and old_values->'whatsapp'->>'status'='SENT' and new_values->>'moved_to'=:'d')
  and exists(select 1 from delivery_audit where delivery_id=:'d'),'audits for both customers');
select t.ok((preview_monthly_bill(:'c2',2025,3)->>'total_paise')::int=16000 and (preview_monthly_bill(:'c1',2025,3)->>'total_paise')::int=0,'correct monthly charges');
select t.fails(format('select correct_delivery(%L,1,%L,0,%L,''new'')',:'a',:'d',:'rates'),'STALE','repeat move never duplicates');
select save_delivery(:'e',0,'DELIVERED',:'lines','third');
select t.fails(format('select correct_delivery(%L,1,%L,1,%L,''new'')',:'e',:'d',:'rates'),'Invalid destination','existing delivery not overwritten');
select generate_monthly_bill(:'c2',2025,3);
select t.fails(format('select correct_delivery(%L,1)',:'d'),'BILLED','billed undo rejected');
select t.fails(format('select correct_delivery(%L,1,%L,2,%L,''new'')',:'d',:'a',:'rates'),'BILLED','billed move rejected');
select t.as_user(:'worker_id');
select t.fails(format('select correct_delivery(%L,1)',:'d'),'another worker','wrong worker undo rejected');
select t.as_user(:'owner_id');
update products set packet_ml=1000,price_paise=3800 where id=:'pk';
select save_delivery(:'e',1,'DELIVERED',replace(:'lines','"qty":4','"qty":2')::jsonb,'edit');
select t.ok((select actual_qty=2 and packet_ml_at_delivery=500 and rate_paise=3000 from delivery_items where delivery_id=:'e' and product_id=:'pk'),'quantity correction retains size and rate');
select correct_delivery(:'e',2);
select t.ok((select sum(actual_qty)=0 and bool_and(priced_at is null) from delivery_items where delivery_id=:'e')
  and (select version=3 and status='PENDING' from delivery_records where id=:'e'),'undo restores stock');
select save_delivery(:'e',3,'CUSTOMER_SKIP');
select correct_delivery(:'e',4);
select t.ok((select version=5 and status='PENDING' from delivery_records where id=:'e'),'accidental skip restored');
select save_delivery(:'e',5,'DELIVERED',replace(replace(:'lines','500','1000'),'3000','3800')::jsonb,'new');
select t.ok((select packet_ml_at_delivery=1000 and rate_paise=3800 from delivery_items where delivery_id=:'e' and product_id=:'pk'),'new delivery uses new packet size and price');
insert into payments(business_id,customer_id,delivery_id,amount_paise,method,paid_on) values (:'b',:'c3',:'e',100,'cash','2025-03-12');
select t.fails(format('select correct_delivery(%L,6)',:'e'),'LINKED_PAYMENT','linked payment not silently reassigned');
select t.ok(not has_function_privilege('anon','correct_delivery(uuid,integer,uuid,integer,jsonb,text)','EXECUTE'),'anonymous execute denied');
\o
select 'CORRECTION CHECKS PASSED: '|| (count(*)-:start_n) from t.log;
