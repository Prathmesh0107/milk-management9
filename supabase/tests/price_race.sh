# A price change holds the product lock; a delivery confirmed meanwhile must wait and charge the new price.
Q() { su postgres -c "psql -qtA -d mmtest -v ON_ERROR_STOP=1"; }
U="select set_config('request.jwt.claim.sub','b0000000-0000-0000-0000-000000000001',true);"
read P B C <<<"$(echo "select p.id||' '||p.business_id||' '||c.id from products p join customers c on c.business_id=p.business_id where p.name='Milk500' limit 1" | Q)"
D=$(echo "insert into delivery_records(business_id,customer_id,delivery_date) values ('$B','$C','2026-02-01') returning id" | Q)
echo "begin; $U select set_product_price('$P',6100); select pg_sleep(2); commit;" | Q >/dev/null &
sleep 1; echo "begin; $U select save_delivery('$D',0,'DELIVERED','[{\"product_id\":\"$P\",\"qty\":1}]'); commit;" | Q >/dev/null; wait
R=$(echo "select rate_paise from delivery_items where delivery_id='$D'" | Q)
# this customer has a special price from January; a second product-priced line is checked via a plain customer
C2=$(echo "insert into customers(business_id,name,phone,whatsapp,address,billing_cycle) values ('$B','Race','2','2','a','daily') returning id" | Q)
D2=$(echo "insert into delivery_records(business_id,customer_id,delivery_date) values ('$B','$C2','2026-02-01') returning id" | Q)
echo "begin; $U select set_product_price('$P',6200); select pg_sleep(2); commit;" | Q >/dev/null &
sleep 1; echo "begin; $U select save_delivery('$D2',0,'DELIVERED','[{\"product_id\":\"$P\",\"qty\":1}]'); commit;" | Q >/dev/null; wait
R2=$(echo "select rate_paise from delivery_items where delivery_id='$D2'" | Q)
[ "$R $R2" = "4200 6200" ] || { echo "FAIL: price race $R $R2"; exit 1; }
echo "PRICE RACE CHECK PASSED"
