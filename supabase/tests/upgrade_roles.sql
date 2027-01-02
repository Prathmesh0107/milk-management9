-- Check isolation under RLS, not a superuser.
set request.jwt.claim.sub='10000000-0000-0000-0000-000000000001';
set role authenticated;
do $$ declare b uuid; a uuid; c uuid; x uuid; d uuid; p uuid;
begin
 select id into b from businesses where name='Route test';
 select id into c from customers where business_id=b limit 1;
 select id into p from products where business_id=b limit 1;
 select id into d from delivery_records where customer_id=c order by delivery_date desc limit 1;
 insert into business_members(business_id,user_id,role,full_name) values
 (b,'10000000-0000-0000-0000-000000000002','worker','W'),
 (b,'10000000-0000-0000-0000-000000000003','admin','M');
 insert into voice_variants(customer_id,business_id,spelling) values(c,b,'Synthetik Entry');
 insert into customers(business_id,name,phone,whatsapp,address,billing_cycle,assigned_worker) values(b,'Other Route','0','0','X','daily','10000000-0000-0000-0000-000000000003') returning id into x;
 a:=create_business('Second business','Owner');
 begin update customers set business_id=a where id=x; raise exception 'tenant changed'; exception when others then if sqlerrm not like 'Business and demo%' then raise; end if; end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
 assert not exists(select from customers where id=x);
 assert exists(select from customers where id=c);
 assert not exists(select from monthly_bills);
 assert not exists(select from payments);
 assert not exists(select from businesses where id=a);
 assert not exists(select from activity_log);
 assert not has_function_privilege('authenticated','guarded_sale(uuid,int,text,jsonb,text,text,text,jsonb,text)','execute');
 begin perform generate_route(a,ist_today());raise exception 'foreign route';exception when others then if sqlerrm<>'Not allowed' then raise; end if;end;
 begin perform preview_monthly_bill(c,2025,2);raise exception 'worker report';exception when others then if sqlerrm<>'Not allowed' then raise; end if;end;
 begin perform set_product_price(p,7000,'x');raise exception 'worker price';exception when others then if sqlerrm<>'Not allowed' then raise; end if;end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
 assert has_right(b,'finance') and not has_right(b,'prices');
 begin update products set price_paise=100 where id=p;raise exception 'admin price';exception when others then if sqlerrm<>'Price permission required' then raise;end if;end;
 raise notice 'RLS, non-member, worker, dual membership and manager checks passed';
end $$;
reset role;
set role authenticated;
do $$ declare b uuid; d uuid; k uuid; p uuid; payload jsonb; ret jsonb; c uuid; target uuid; q jsonb;
begin
 select id into b from businesses where name='Route test';
 select id into p from products where business_id=b limit 1;
 select id into c from customers where business_id=b and name='Synthetic Entry';
 select id into d from delivery_records where customer_id=c and delivery_date=ist_today();
 payload:=jsonb_build_array(jsonb_build_object('product_id',p,'qty',2,'rate',5000,'unit','packet','packet_ml',500));
 begin perform save_delivery(d,0,'DELIVERED',payload,null,'regular','voice',null,null,1,'Synthetic Entry');raise exception 'stale names';exception when others then if sqlerrm not like 'STALE%' then raise; end if;end;
 ret:=save_delivery(d,0,'DELIVERED',payload,'message','regular','voice',jsonb_build_object(p,2),null,2,'Synthetic Entry');
 assert ret->>'outcome'='saved';
 k:=register_route_customer(b,'{"name":"Second Stop","address":"A","phone":"1","whatsapp":"1","billing_cycle":"daily"}',p,2,ist_today(),null,null);
 select id into target from delivery_records where customer_id=k and delivery_date=ist_today();
 ret:=correct_delivery(d,1,target,0,jsonb_build_object(p,5000),'moved');
 assert ret#>>'{target,status}'='DELIVERED' and ret#>>'{row,status}'='PENDING';
 begin perform save_delivery(d,2,'DELIVERED',jsonb_set(payload,'{0,rate}','1000'),null,'regular','offline');raise exception 'outdated quote';exception when others then if sqlerrm<>'PRICE_CHANGED' then raise;end if;end;
 ret:=save_delivery(d,2,'DELIVERED',payload,null,'regular','offline',jsonb_build_object(p,2));
 assert ret->>'outcome'='saved';
 assert (select count(*)>=1 from activity_log where source='offline' and business_id=b);
 assert (outstanding_balances(b)->>'total')::int=27000;
 raise notice 'Voice refresh, move, offline quote, audit and balances passed';
end $$;
reset role;
-- A worker with a cached, previously shared stop cannot use it after reassignment.
begin;
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-0000-0000-000000000001';
do $$ declare d uuid; c uuid; v int;
begin
 select r.id,r.customer_id,r.version into strict d,c,v from delivery_records r join customers k on k.id=r.customer_id
 where k.name='Synthetic Entry' and r.delivery_date=ist_today() and r.status='DELIVERED' and r.worker_id is null;
 update customers set assigned_worker='10000000-0000-0000-0000-000000000003' where id=c;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000002',true);
 assert not exists(select from delivery_records where id=d);
 begin perform save_delivery(d,v,'DELIVERED');raise exception 'stale result exposed';exception when others then if sqlerrm<>'Not allowed' then raise; end if;end;
 begin perform save_delivery(d,v,'CUSTOMER_SKIP','[]',null,'edit');raise exception 'stale skip';exception when others then if sqlerrm<>'Not allowed' then raise; end if;end;
 begin perform correct_delivery(d,v);raise exception 'stale undo';exception when others then if sqlerrm<>'Not allowed' then raise; end if;end;
 raise notice 'Reassigned stop rejected on repeat, edit and undo';
end $$;
rollback;
