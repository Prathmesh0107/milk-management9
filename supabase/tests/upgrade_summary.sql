set role authenticated;
set request.jwt.claim.sub='10000000-0000-0000-0000-000000000001';
do $$ declare b uuid; v jsonb; c uuid;
begin
 select id into b from businesses where name='Route test';
 v:=route_summary(b,ist_today());
 assert v->>'expected'='2';
 assert v#>>'{sales,0,amount}'='20000' and v#>>'{sales,0,ml}'='2000';
 assert v#>>'{forecast,0,packets}'='4';
 select id into c from customers where name='Second Stop';
 update customers set paused_from=ist_today()+1,resume_on=ist_today()+3 where id=c;
 assert (route_summary(b,ist_today()+1)->>'expected')='1';
 assert (route_summary(b,ist_today()+3)->>'expected')='2';
 insert into reminder_events(business_id,customer_id,balance_paise) values(b,c,10000);
 assert exists(select from reminder_events where customer_id=c);
 raise notice 'Forecast, closing, vacation, reminder passed';
end $$;
reset role;
