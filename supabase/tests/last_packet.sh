#!/usr/bin/env bash
set -eu
query(){ psql -XqtA -v ON_ERROR_STOP=1 "$@"; }
owner=10000000-0000-0000-0000-000000000001
read -r p a b <<<"$(query <<SQL
set request.jwt.claim.sub='$owner';
select create_business('Last packet','Owner') as biz \gset
insert into business_members(business_id,user_id,full_name,role) select :'biz',id,'Worker','worker' from auth.users where id<>'$owner';
insert into products(business_id,name,unit,packet_ml,price_paise) values(:'biz','Cow','packet',500,4100) returning id as p \gset
insert into customers(business_id,name,phone,whatsapp,address,billing_cycle,assigned_worker) select :'biz','Route','0','0','A','daily',id from auth.users where id<>'$owner';
insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date) select :'biz',id,:'p',1,4100,ist_today() from customers where business_id=:'biz';
insert into stock_entries(business_id,entry_date,product_id,loaded_qty) values(:'biz',ist_today(),:'p',1);
do \$\$ begin perform generate_route((select id from businesses where name='Last packet'),ist_today()); end \$\$;
select :'p'||' '||string_agg(id::text,' ' order by worker_id) from delivery_records where business_id=:'biz';
SQL
)"
sell(){ query -c "begin; set role authenticated; set request.jwt.claim.sub='10000000-0000-0000-0000-00000000000$1'; select save_delivery('$2',0,'DELIVERED','[{\"product_id\":\"$p\",\"qty\":1,\"rate\":4100}]'); select pg_sleep(0.4); commit;"; }
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
sell 2 "$a" >"$d/a" 2>&1 & first=$!
sell 3 "$b" >"$d/b" 2>&1 & second=$!
wait "$first" || true
wait "$second" || true
if [ "$(grep -l 'Insufficient stock' "$d"/* | wc -l)" != 1 ] || [ "$(query -c "select sum(actual_qty) from delivery_items where product_id='$p'")" != 1 ]; then cat "$d"/*; exit 1; fi
echo 'Last packet race passed'
