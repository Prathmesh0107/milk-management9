# Two real sessions. The second starts while the first holds the customer lock, and must be seen waiting.
Q() { su postgres -c "psql -qtA -d mmtest -v ON_ERROR_STOP=1" 2>&1; }
U="select set_config('request.jwt.claim.sub','c0000000-0000-0000-0000-000000000001',false);"
fail() { echo "FAIL: $*"; exit 1; }
ids=$(Q <<SQL
insert into auth.users(id,email) values ('c0000000-0000-0000-0000-000000000001','r') on conflict do nothing;
$U
select create_business('Race','O') as b \gset
insert into products(business_id,name,unit,price_paise) values (:'b','R','packet',4500) returning id as p \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle,billing_method) values (:'b','A','1','1','a','monthly','actual'),(:'b','B','2','2','a','monthly','actual');
insert into delivery_records(business_id,customer_id,delivery_date) select :'b',id,'2025-11-03' from customers where business_id=:'b';
select save_delivery(id,0,'DELIVERED',('[{"product_id":"' || :'p' || '","qty":2}]')::jsonb,'m') from delivery_records where business_id=:'b';
select 'IDS', :'p', (select id from customers where business_id=:'b' and name='A'), (select id from customers where business_id=:'b' and name='B');
SQL
)
IFS='|' read _ P A B <<<"$(echo "$ids" | grep '^IDS')"
[ -n "$B" ] || fail "setup: $ids"
rec() { echo "select id from delivery_records where customer_id='$1'" | Q; }
DA=$(rec $A); DB=$(rec $B)
edit() { echo "select save_delivery('$1',1,'DELIVERED','[{\"product_id\":\"$P\",\"qty\":3}]','changed');"; }
bill() { echo "select generate_monthly_bill('$1',2025,11);"; }
total() { echo "select total_paise from monthly_bills where customer_id='$1' and status='ACTIVE'" | Q; }
state() { echo "select md5(concat((select to_jsonb(r) from delivery_records r where id='$1'), (select jsonb_agg(to_jsonb(i) order by i.id) from delivery_items i where delivery_id='$1'), (select to_jsonb(w) from whatsapp_logs w where delivery_id='$1'), (select count(*) from delivery_audit where delivery_id='$1')))" | Q; }
race() {   # $1 runs first and holds its transaction open, $2 arrives meanwhile
  F=$(mktemp); S=$(mktemp)
  printf "begin; %s %s select pg_sleep(3); commit;" "$U" "$1" | Q >$F &
  sleep 1; printf "set application_name='second'; %s %s" "$U" "$2" | Q >$S &
  sleep 1; W=$(echo "select count(*) from pg_stat_activity where application_name='second' and wait_event_type='Lock'" | Q); wait
  OUT=$(cat $F $S); [ "$W" = 1 ] || fail "second session did not wait ($3): $OUT"
  echo "$OUT" | grep -qi deadlock && fail "deadlock ($3)"; return 0
}
race "$(edit $DA)" "$(bill $A)" "delivery first"
[ "$(total $A)" = 13500 ] || fail "A: bill missed the committed delivery: $(total $A) $OUT"
echo "SCENARIO A PASSED (delivery first, bill includes it)"
before=$(state $DB)
race "$(bill $B)" "$(edit $DB)" "bill first"
echo "$OUT" | grep -q BILLED || fail "B: expected BILLED: $OUT"
[ "$(total $B)" = 9000 ] || fail "B: bill total $(total $B)"
[ "$(state $DB)" = "$before" ] || fail "B: delivery data changed"
echo "SCENARIO B PASSED (bill first, edit rejected, nothing changed)"

# Demo removal against a delivery save: waits, then completes without deadlock.
D=$(Q <<SQL
$U
select create_business('RaceDemo','O') as b \gset
select load_demo_data(:'b');
select 'IDS', :'b', r.id, r.version, i.product_id from delivery_records r join delivery_items i on i.delivery_id=r.id
 where r.business_id=:'b' and r.status='PENDING' and not exists (select 1 from monthly_bills m where m.customer_id=r.customer_id and m.status='ACTIVE' and m.bill_month=date_trunc('month',r.delivery_date)::date) limit 1;
SQL
)
IFS='|' read _ BZ DR V DP <<<"$(echo "$D" | grep '^IDS')"
[ -n "$DR" ] || fail "no pending demo delivery: $D"
race "select save_delivery('$DR',$V,'DELIVERED','[{\"product_id\":\"$DP\",\"qty\":1}]');" "select remove_demo_data('$BZ');" "demo removal"
[ "$(echo "select count(*) from delivery_records where business_id='$BZ'" | Q)" = 0 ] || fail "demo not removed: $OUT"
echo "DEMO REMOVAL RACE PASSED"
