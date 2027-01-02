#!/usr/bin/env bash
# Use only the disposable local mmtest database created by run.sh.
set -eu
Q() { su postgres -c "psql -qtA -d mmtest -v ON_ERROR_STOP=1" 2>&1; }
U="select set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111111111',false);"
setup=$(Q <<SQL
$U
select create_business('Concurrent corrections','Owner') as biz \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle)
  select :'biz',name,'1','1','a','monthly' from (values ('A'),('B'),('C'),('D')) as n(name);
insert into products(business_id,name,unit,packet_ml,price_paise)
  values (:'biz','Cow','packet',500,3000) returning id as pk \gset
insert into delivery_records(business_id,customer_id,delivery_date)
  select :'biz',id,'2025-03-12' from customers where business_id=:'biz';
select save_delivery(r.id,0,'DELIVERED',jsonb_build_array(jsonb_build_object('product_id',:'pk','qty',3)),'before')
  from delivery_records r join customers c on c.id=r.customer_id where c.business_id=:'biz' and c.name in ('A','C');
select 'STOPS',:'pk',string_agg(r.id::text,'|' order by c.name)
  from delivery_records r join customers c on c.id=r.customer_id where c.business_id=:'biz';
SQL
)
IFS='|' read -r _ PK A B C D <<<"$(echo "$setup" | grep '^STOPS')"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
move() { echo "select correct_delivery('$1',1,'$2',0,jsonb_build_object('$PK',3000),'after');"; }
race() {
  echo "begin; $U $1 select pg_sleep(2); commit;" | Q >"$tmp/first" &
  first=$!
  sleep 0.6
  echo "set application_name='mm_correction_wait'; $U $2" | Q >"$tmp/second" &
  second=$!
  sleep 0.5
  waiters=$(echo "select count(*) from pg_stat_activity where application_name='mm_correction_wait' and wait_event_type='Lock'" | Q)
  wait "$first" || { cat "$tmp/first"; exit 1; }
  if wait "$second"; then echo "Expected second action to fail"; exit 1; fi
  if [ "$waiters" != 1 ] || ! grep -q "$3" "$tmp/second"; then cat "$tmp/first" "$tmp/second"; exit 1; fi
}
race "$(move "$A" "$B")" "select save_delivery('$B',0,'DELIVERED',jsonb_build_array(jsonb_build_object('product_id','$PK','qty',1)),'other');" STALE
[ "$(echo "select sum(actual_qty) from delivery_items where delivery_id in ('$A','$B')" | Q)" = 3 ]
[ "$(echo "select status from delivery_records where id='$B'" | Q)" = DELIVERED ]
echo "MOVE / SIMULTANEOUS TARGET EDIT PASSED"
race "select generate_monthly_bill((select customer_id from delivery_records where id='$C'),2025,3);" "$(move "$C" "$D")" BILLED
[ "$(echo "select string_agg(status,',' order by id='$C') from delivery_records where id in ('$C','$D')" | Q)" = PENDING,DELIVERED ]
echo "BILL / SIMULTANEOUS MOVE PASSED"
