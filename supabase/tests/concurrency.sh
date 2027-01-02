# Two sessions save the same version at once: exactly one must win.
Q() { su postgres -c "psql -qtA -d mmtest -v ON_ERROR_STOP=1"; }
read D V P <<<"$(echo "select r.id||' '||r.version||' '||p.id from delivery_records r join products p on p.business_id=r.business_id and p.name='P500' where r.delivery_date='2026-03-01' limit 1" | Q)"
call() { echo "begin; select set_config('request.jwt.claim.sub','a0000000-0000-0000-0000-000000000001',true); select save_delivery('$D',$V,'DELIVERED','[{\"product_id\":\"$P\",\"qty\":$1}]'); select pg_sleep(1); commit;" | Q 2>&1; }
A=$(mktemp); B=$(mktemp); call 4 >$A & call 5 >$B & wait
[ "$(cat $A $B | grep -c STALE)" = 1 ] || { cat $A $B; echo "FAIL: concurrency"; exit 1; }
echo "CONCURRENCY CHECK PASSED"
