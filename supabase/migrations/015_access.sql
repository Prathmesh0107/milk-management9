begin;
-- Existing admin is the manager role. Owners may delegate capabilities per membership.
alter table business_members add column permissions text[] not null default array['products','finance']::text[];
create function public.has_right(b uuid,k text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select from business_members where business_id=b and user_id=auth.uid() and active and
 (role='owner' or (role='admin' and k=any(permissions))))
$$;
create function public.can_visit(b uuid,c uuid) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select is_member(b) and exists(select from customers where business_id=b and id=c and
 (is_manager(b) or assigned_worker is null or assigned_worker=auth.uid()))
$$;
revoke all on function has_right(uuid,text),can_visit(uuid,uuid) from public,anon;
grant execute on function has_right(uuid,text),can_visit(uuid,uuid) to authenticated;
create policy visit_customer on customers as restrictive for select to authenticated using(is_manager(business_id) or assigned_worker is null or assigned_worker=auth.uid());
create policy visit_plan on customer_product_plans as restrictive for select to authenticated using(can_visit(business_id,customer_id));
create policy visit_variant on voice_variants as restrictive for select to authenticated using(can_visit(business_id,customer_id));
create policy visit_stop on delivery_records as restrictive for select to authenticated using(can_visit(business_id,customer_id) and
 (is_manager(business_id) or worker_id is null or worker_id=auth.uid()));
create policy visit_item on delivery_items as restrictive for select to authenticated using(exists(select from delivery_records r where r.id=delivery_id));
create policy visit_message on whatsapp_logs as restrictive for all to authenticated using(
 (bill_id is not null and has_right(business_id,'finance')) or exists(select from delivery_records r where r.id=delivery_id and r.customer_id=whatsapp_logs.customer_id))
 with check((bill_id is not null and has_right(business_id,'finance')) or exists(select from delivery_records r where r.id=delivery_id and r.customer_id=whatsapp_logs.customer_id));
create policy stock_read on stock_entries as restrictive for select to authenticated using(is_manager(business_id) or worker_id=auth.uid() or worker_id is null);
do $$ declare t text; begin
 foreach t in array array['monthly_bills','monthly_bill_items','payments','payment_reversals','customer_subscriptions','activity_log'] loop
 execute format('create policy financial_access on %I as restrictive for all to authenticated using(has_right(business_id,''finance'')) with check(has_right(business_id,''finance''))',t);
 end loop;
end $$;
create policy product_insert on products as restrictive for insert to authenticated with check(has_right(business_id,'products') and demo_batch_id is null);
create policy product_update on products as restrictive for update to authenticated using(has_right(business_id,'products')) with check(has_right(business_id,'products'));
create policy worker_admin on business_members for all to authenticated using(role='worker' and has_right(business_id,'staff'))
 with check(role='worker' and has_right(business_id,'staff'));
-- Do not allow forged demo tags or moving a row between businesses even for dual members.
create function public.keep_tenant() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' and (new.business_id<>old.business_id or (to_jsonb(new)->>'demo_batch_id') is distinct from (to_jsonb(old)->>'demo_batch_id'))
 then raise exception 'Business and demo batch cannot change'; end if;
 if tg_table_name in ('payments','whatsapp_logs','customer_product_plans') and tg_op='INSERT' then
  if new.demo_batch_id is distinct from (select demo_batch_id from customers where id=new.customer_id and business_id=new.business_id)
  then raise exception 'Invalid demo reference'; end if;
 end if;
 if tg_table_name='stock_entries' then if new.demo_batch_id is distinct from (select demo_batch_id from products where id=new.product_id and business_id=new.business_id) then raise exception 'Invalid stock batch'; end if;end if;
 if tg_table_name='customers' then
  if tg_op='INSERT' and current_user='authenticated' and new.demo_batch_id is not null then raise exception 'Use the demo loader'; end if;
  if new.assigned_worker is not null and not exists(select from business_members where business_id=new.business_id and user_id=new.assigned_worker and active)
   then raise exception 'Invalid worker'; end if;
 elsif tg_table_name='products' then
  if tg_op='UPDATE' and new.price_paise<>old.price_paise and not has_right(new.business_id,'prices') then raise exception 'Price permission required'; end if;
 elsif tg_table_name='payments' then
  if new.delivery_id is not null and not exists(select from delivery_records where business_id=new.business_id and id=new.delivery_id and customer_id=new.customer_id)
   then raise exception 'Invalid payment link'; end if;
 end if;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['customers','products','business_members','whatsapp_logs','payments','stock_entries','customer_product_plans'] loop
 execute format('create trigger zz_keep_tenant before insert or update on %I for each row execute function keep_tenant()',t);
 end loop;
end $$;
-- Do not expose the old definer RPCs with less restrictive financial checks.
create or replace function public.preview_monthly_bill(p_customer uuid, p_year integer, p_month integer) returns jsonb
language plpgsql security definer set search_path = public,pg_temp as $$
declare b uuid; m date; res jsonb;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select business_id into b from customers where id = p_customer;
  if b is null or not has_right(b,'finance') then raise exception 'Not allowed'; end if;
  if p_year not between 2000 and 2100 or p_month not between 1 and 12 then raise exception 'Invalid month'; end if;
  m := make_date(p_year, p_month, 1);
  if m > date_trunc('month', ist_today())::date then raise exception 'You cannot bill a future month'; end if;
  res := _compute_bill(p_customer, m);
  return res || jsonb_build_object('is_estimate', not (res->>'period_closed')::boolean);
end $$;
create or replace function public.generate_monthly_bill(p_customer uuid, p_year integer, p_month integer) returns jsonb
language plpgsql security definer set search_path = public,pg_temp as $$
declare c customers; m date; res jsonb; v_bill uuid; v_existing uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into c from customers where id = p_customer;
  if c.id is null or not has_right(c.business_id,'finance') then raise exception 'Not allowed'; end if;
  if p_year not between 2000 and 2100 or p_month not between 1 and 12 then raise exception 'Invalid month'; end if;
  m := make_date(p_year, p_month, 1);

  perform 1 from customers where id = p_customer for update;      -- serialises double-clicks / parallel requests / retries for this customer
  select id into v_existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = m and status = 'ACTIVE';
  if v_existing is not null then return jsonb_build_object('created', false, 'already_exists', true, 'bill_id', v_existing); end if;

  if (m + interval '1 month' - interval '1 day')::date >= ist_today() then
    raise exception 'This month is not finished yet. A bill can be generated only after the month ends; until then it is only an estimate.'; end if;

  res := _compute_bill(p_customer, m);
  if (res->>'pending_days')::integer > 0 then
    raise exception '% delivery day(s) are still Pending in this month. Mark them first, then generate the bill.', res->>'pending_days'; end if;
  if (res->>'total_paise')::integer <= 0 then raise exception 'Nothing to bill for this month'; end if;
  begin
    insert into monthly_bills(business_id, customer_id, bill_month, method, total_paise, generated_by, delivered_days, absent_days, skip_days, subscription_paise)
    values (c.business_id, p_customer, m, c.billing_method, (res->>'total_paise')::integer, auth.uid(),
            (res->>'delivered_days')::integer, (res->>'absent_days')::integer, (res->>'skip_days')::integer, (res->>'subscription_paise')::integer)
    returning id into v_bill;
  exception when unique_violation then      -- backstop: monthly_bills_one_active
    select id into v_existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = m and status = 'ACTIVE';
    return jsonb_build_object('created', false, 'already_exists', true, 'bill_id', v_existing);
  end;
  insert into monthly_bill_items(business_id, bill_id, product_id, product_name, qty, rate_paise, unit, packet_ml, amount_paise, billed)
  select c.business_id, v_bill, l.product_id, l.product_name, l.qty, l.rate_paise, l.unit, l.packet_ml,
         case when c.billing_method = 'actual' then l.amount_paise else 0 end, c.billing_method = 'actual'
  from jsonb_to_recordset(res->'lines') as l(product_id uuid, product_name text, qty integer, rate_paise integer, unit text, packet_ml integer, amount_paise integer);
  return jsonb_build_object('created', true, 'already_exists', false, 'bill_id', v_bill, 'total_paise', (res->>'total_paise')::integer);
end $$;
create or replace function public.record_payment(p_bill uuid, p_amount_paise integer, p_method text, p_paid_on date, p_reference text, p_notes text, p_key text) returns jsonb
language plpgsql security definer set search_path = public,pg_temp as $$
declare b monthly_bills; v_pay uuid; v_old payments; paid integer;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into b from monthly_bills where id = p_bill for update;           -- serialises payments for this bill
  if b.id is null or not has_right(b.business_id,'finance') then raise exception 'Not allowed'; end if;
  if p_key is null or length(btrim(p_key)) = 0 then raise exception 'A request key is required'; end if;

  select * into v_old from payments where business_id = b.business_id and idempotency_key = p_key;     -- retry / double-click: return the first result
  if v_old.id is not null then
    if v_old.bill_id is distinct from p_bill then raise exception 'This request key was used for a different payment'; end if;
    paid := bill_paid_paise(p_bill);
    return jsonb_build_object('payment_id', v_old.id, 'duplicate', true, 'paid_paise', paid, 'balance_paise', b.total_paise - paid);
  end if;

  if b.status <> 'ACTIVE' then raise exception 'This bill is void'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then raise exception 'Payment must be more than zero'; end if;
  if p_method not in ('cash','upi','other') then raise exception 'Invalid payment method'; end if;
  if coalesce(p_paid_on, ist_today()) > ist_today() then raise exception 'Payment date cannot be in the future'; end if;
  paid := bill_paid_paise(p_bill);
  if paid + p_amount_paise > b.total_paise then raise exception 'Payment is more than the outstanding balance of % paise', b.total_paise - paid; end if;

  insert into payments(business_id, customer_id, bill_id, amount_paise, method, paid_on, idempotency_key, recorded_by, reference, notes)
  values (b.business_id, b.customer_id, p_bill, p_amount_paise, p_method, coalesce(p_paid_on, ist_today()), p_key, auth.uid(), nullif(btrim(p_reference), ''), nullif(btrim(p_notes), ''))
  returning id into v_pay;
  paid := paid + p_amount_paise;
  return jsonb_build_object('payment_id', v_pay, 'duplicate', false, 'paid_paise', paid, 'balance_paise', b.total_paise - paid);
end $$;
create or replace function public.reverse_payment(p_payment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public,pg_temp as $$
declare p payments; v_rev uuid;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into p from payments where id = p_payment for update;
  if p.id is null or not has_right(p.business_id,'finance') then raise exception 'Not allowed'; end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'A reason is required'; end if;
  if exists (select 1 from payment_reversals where payment_id = p_payment) then raise exception 'This payment was already reversed'; end if;
  insert into payment_reversals(business_id, payment_id, reason, reversed_by) values (p.business_id, p_payment, btrim(p_reason), auth.uid()) returning id into v_rev;
  return jsonb_build_object('reversal_id', v_rev);
end $$;
create or replace function public.void_monthly_bill(p_bill uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public,pg_temp as $$
declare b monthly_bills;
begin
  if auth.uid() is null then raise exception 'Not authenticated'; end if;
  select * into b from monthly_bills where id = p_bill for update;
  if b.id is null or not has_right(b.business_id,'finance') then raise exception 'Not allowed'; end if;
  if b.status = 'VOID' then raise exception 'This bill is already void'; end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then raise exception 'A reason is required'; end if;
  if bill_paid_paise(p_bill) > 0 then raise exception 'Reverse the payments on this bill before voiding it'; end if;
  update monthly_bills set status = 'VOID', voided_at = now(), voided_by = auth.uid(), void_reason = btrim(p_reason) where id = p_bill;
  return jsonb_build_object('voided', true, 'bill_id', p_bill);
end $$;
create or replace function public.set_product_price(p_product uuid, p_price integer, p_reason text default null) returns void
language plpgsql security definer set search_path = public,pg_temp as $$
declare p products; begin
  select * into p from products where id = p_product for update;
  if p.id is null or not has_right(p.business_id,'prices') then raise exception 'Not allowed'; end if;
  if p_price is null or p_price <= 0 or p_price > 10000000 then raise exception 'Invalid price'; end if;
  perform set_config('app.price_reason', coalesce(left(p_reason, 200), ''), true);
  update products set price_paise = p_price where id = p_product;
  perform set_config('app.price_reason', '', true);
end $$;
create or replace function public.allocate_stock() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare w uuid;
begin
 if tg_when='BEFORE' then
  if tg_op='UPDATE' and (new.business_id,new.entry_date,new.worker_id,new.product_id) is distinct from
   (old.business_id,old.entry_date,old.worker_id,old.product_id) then raise exception 'Allocation identity cannot change'; end if;
  perform stock_lock(new.business_id,new.entry_date);
  if new.worker_id is not null and not exists(select from business_members where business_id=new.business_id and user_id=new.worker_id and active)
   then raise exception 'Invalid worker'; end if;
  if new.approved_negative then
   if not has_right(new.business_id,'negative') or nullif(trim(new.notes),'') is null then raise exception 'Approval rights and a reason in Notes are required'; end if;
   new.approved_by:=auth.uid(); new.approved_at:=clock_timestamp();
  else new.approved_by:=null; new.approved_at:=null; end if;
  return new;
 end if;
 perform stock_check(new.business_id,new.entry_date,new.product_id,new.worker_id);
 -- Re-evaluate any sales already charged against the shared pool.
 for w in select distinct r.worker_id from delivery_records r join delivery_items i on i.delivery_id=r.id
 where r.business_id=new.business_id and r.delivery_date=new.entry_date and r.status='DELIVERED' and i.product_id=new.product_id and i.actual_qty>0 loop
 perform stock_check(new.business_id,new.entry_date,new.product_id,w);
 end loop;
 return null;
end $$;
create or replace function public.outstanding_balances(p_business uuid) returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
 with amounts as (
  select customer_id,total_paise::bigint as v from monthly_bills where business_id=p_business and status='ACTIVE'
  union all select customer_id,-amount_paise::bigint from payments p where p.business_id=p_business
  and not exists(select from payment_reversals where payment_id=p.id)
  union all select r.customer_id,case when i.unit='ml' then (i.actual_qty::bigint*i.rate_paise+500)/1000 else i.actual_qty::bigint*i.rate_paise end
  from delivery_records r join delivery_items i on i.delivery_id=r.id join customers c on c.id=r.customer_id
  where r.business_id=p_business and r.status='DELIVERED' and c.billing_cycle='daily'
 ), balances as(select customer_id,greatest(sum(v),0) v from amounts group by customer_id)
 select jsonb_build_object('total',coalesce(sum(v),0),'perCustomer',coalesce(jsonb_object_agg(customer_id,v),'{}'))
 from balances where has_right(p_business,'finance')
$$;
revoke all on function keep_tenant(),freeze_unit(),freeze_name(),plan_guard(),guard_variant() from public,anon,authenticated;

revoke truncate on businesses,business_members,customers,products,stock_entries,customer_product_plans,monthly_bills,monthly_bill_items,
 payments,payment_reversals,delivery_items,delivery_records,whatsapp_logs,activity_log,delivery_audit,voice_variants,customer_subscriptions,product_price_history,demo_batches from authenticated,anon;
-- Demo inventory is pooled across the demo workers.
create or replace function public.load_demo_data(p_business uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); b uuid; d0 date := ist_today(); m0 date := date_trunc('month', ist_today())::date;
  pm date := (date_trunc('month', ist_today()) - interval '1 month')::date;
  members uuid[]; cid uuid; c record; res jsonb; v_bill uuid; total int; paid int;
  p_c5 uuid; p_b5 uuid; p_c1 uuid;
begin
  if uid is null or not is_owner(p_business) then raise exception 'Only the business owner can load demo data'; end if;
  insert into demo_batches(business_id, created_by) values (p_business, uid)
    on conflict (business_id) where removed_at is null do nothing returning id into b;
  if b is null then
    select id into b from demo_batches where business_id = p_business and removed_at is null;
    return jsonb_build_object('created', false, 'batch_id', b);
  end if;
  select coalesce(array_agg(user_id order by created_at, id), '{}') into members from business_members where business_id = p_business and active;
  if cardinality(members) = 0 then raise exception 'No active staff in this business'; end if;

  insert into products(business_id,name,category,unit,packet_ml,price_paise,demo_batch_id)
    values (p_business,'Demo: Cow Milk 500 ml Packet','Cow','packet',500,3000,b) returning id into p_c5;
  insert into products(business_id,name,category,unit,packet_ml,price_paise,demo_batch_id)
    values (p_business,'Demo: Buffalo Milk 500 ml Packet','Buffalo','packet',500,4000,b) returning id into p_b5;
  insert into products(business_id,name,category,unit,packet_ml,price_paise,demo_batch_id)
    values (p_business,'Demo: Cow Milk 1 Litre Packet','Cow','packet',1000,5800,b) returning id into p_c1;

  for c in select * from (values
    (1,'Rahul Sharma', 'Shivaji Nagar','en','monthly','actual',null::int, 2,0,0),
    (2,'Amit Patil',   'Gandhi Chowk', 'mr','monthly','actual',null,      0,1,0),
    (3,'Sneha Kulkarni','Ausa Road',   'hi','monthly','actual',null,      0,0,1),
    (4,'Vikram Deshmukh','Shivaji Nagar','mr','monthly','fixed',180000,   2,0,0),
    (5,'Priya Jadhav', 'Gandhi Chowk', 'hi','monthly','fixed', 120000,    0,1,0),
    (6,'Suresh Pawar', 'Ausa Road',    'mr','daily',  'actual',null,      1,1,0),
    (7,'Anita More',   'Shivaji Nagar','hi','daily',  'actual',null,      0,0,1),
    (8,'Rajesh Gaikwad','Gandhi Chowk','en','monthly','actual',null,      1,1,0),
    (9,'Kavita Shinde','Ausa Road',    'en','daily',  'actual',null,      1,0,0)
  ) as v(n,name,area,lang,cycle,method,fee,q_c5,q_b5,q_c1) order by n loop
    insert into customers(business_id,name,phone,whatsapp,address,area,landmark,language,billing_cycle,billing_method,fixed_fee_paise,assigned_worker,paused_from,created_by,demo_batch_id)
    values (p_business, c.name, '+91999990000'||c.n, '+91999990000'||c.n, 'Flat '||(100+c.n)||', '||c.area||', Latur', c.area, 'Demo address', c.lang,
      c.cycle, c.method, c.fee, members[1 + c.n % cardinality(members)], case when c.n = 9 then d0 - 3 end, uid, b) returning id into cid;
    insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,start_date,demo_batch_id)
      select p_business, cid, pr.id, q.qty, pr.price_paise, pm, b
      from (values (p_c5, c.q_c5), (p_b5, c.q_b5), (p_c1, c.q_c1)) q(pid, qty) join products pr on pr.id = q.pid where q.qty > 0;
  end loop;

  -- Past days are always finished (never PENDING), so last month can be billed. Today: 3 delivered, 5 pending, 1 paused.
  insert into delivery_records(business_id,customer_id,delivery_date,status,worker_id,delivered_at,marked_by,demo_batch_id)
  select p_business, x.id, x.d, x.st, x.assigned_worker,
         case when x.st = 'DELIVERED' then (x.d + time '06:30' + make_interval(mins => x.n)) at time zone 'Asia/Kolkata' end,
         case when x.st <> 'PENDING' then uid end, b
  from (select k.id, k.assigned_worker, right(k.phone,1)::int n, g::date d,
          case when k.paused_from is not null and g::date >= k.paused_from then 'PAUSED'
               when g::date = d0 then case when right(k.phone,1)::int in (1,2,6) then 'DELIVERED' else 'PENDING' end
               when (right(k.phone,1)::int * 5 + extract(day from g)::int) % 13 = 0 then 'ABSENT'
               when (right(k.phone,1)::int * 3 + extract(day from g)::int) % 17 = 0 then 'CUSTOMER_SKIP'
               else 'DELIVERED' end st
        from customers k, generate_series(pm::timestamp, d0::timestamp, interval '1 day') g where k.demo_batch_id = b) x;

  insert into delivery_items(business_id,delivery_id,product_id,planned_qty,actual_qty,rate_paise,unit,demo_batch_id)
  select p_business, r.id, pl.product_id, pl.daily_qty,
    case when r.status <> 'DELIVERED' then 0
         else pl.daily_qty + case when (right(k.phone,1)::int + extract(day from r.delivery_date)::int) % 11 = 0 then 1 else 0 end end,
    pl.price_paise, 'packet', b
  from delivery_records r join customers k on k.id = r.customer_id join customer_product_plans pl on pl.customer_id = k.id
  where r.demo_batch_id = b;

  -- loaded = everything needed + wastage + spare packets (2 today, 1 earlier), so remaining is never negative
  insert into stock_entries(business_id,entry_date,product_id,worker_id,opening_qty,loaded_qty,wastage_qty,notes,created_by,demo_batch_id)
  select p_business, x.d, x.product_id, null, 0, x.need + x.w + case when x.d = d0 then 2 else 1 end, x.w, 'Demo stock', uid, b
  from (select r.delivery_date d, i.product_id,
          coalesce(sum(greatest(i.planned_qty, i.actual_qty)) filter (where r.status <> 'PAUSED'), 0)::int need,
          case when r.delivery_date < d0 and extract(day from r.delivery_date)::int % 6 = 0 then 1 else 0 end w
        from delivery_records r join delivery_items i on i.delivery_id = r.id where r.demo_batch_id = b group by r.delivery_date, i.product_id) x;

  -- Last month's bills, computed by the same function the app uses. Rajesh (8) is left unbilled to generate live.
  -- Rahul/Priya fully paid, Amit/Vikram part paid, Sneha unpaid.
  for c in select id, billing_method, right(phone,1)::int n from customers where demo_batch_id = b and billing_cycle = 'monthly' and right(phone,1) <> '8' loop
    res := _compute_bill(c.id, pm); total := (res->>'total_paise')::int;
    insert into monthly_bills(business_id,customer_id,bill_month,method,total_paise,generated_by,delivered_days,absent_days,skip_days,subscription_paise,demo_batch_id)
    values (p_business, c.id, pm, c.billing_method, total, uid, (res->>'delivered_days')::int, (res->>'absent_days')::int, (res->>'skip_days')::int, (res->>'subscription_paise')::int, b)
    returning id into v_bill;
    insert into monthly_bill_items(business_id,bill_id,product_id,product_name,qty,rate_paise,unit,packet_ml,amount_paise,billed,demo_batch_id)
    select p_business, v_bill, l.product_id, l.product_name, l.qty, l.rate_paise, l.unit, l.packet_ml,
           case when c.billing_method = 'actual' then l.amount_paise else 0 end, c.billing_method = 'actual', b
    from jsonb_to_recordset(res->'lines') as l(product_id uuid, product_name text, qty int, rate_paise int, unit text, packet_ml int, amount_paise int);
    paid := case when c.n in (1,5) then total when c.n in (2,4) then (total / 200) * 100 else 0 end;
    if paid > 0 then
      insert into payments(business_id,customer_id,bill_id,amount_paise,method,paid_on,idempotency_key,recorded_by,demo_batch_id)
      values (p_business, c.id, v_bill, paid, case when c.n % 2 = 0 then 'upi' else 'cash' end, least(d0, m0 + 2), 'demo:'||b||':bill:'||v_bill, uid, b);
    end if;
  end loop;

  -- Daily customers pay as they go; only the last 3 days are still owed.
  insert into payments(business_id,customer_id,delivery_id,amount_paise,method,paid_on,idempotency_key,recorded_by,demo_batch_id)
  select p_business, r.customer_id, r.id, sum(i.actual_qty * i.rate_paise)::int, 'cash', r.delivery_date, 'demo:'||b||':del:'||r.id, uid, b
  from delivery_records r join customers k on k.id = r.customer_id join delivery_items i on i.delivery_id = r.id
  where r.demo_batch_id = b and r.status = 'DELIVERED' and k.billing_cycle = 'daily' and r.delivery_date <= d0 - 3
  group by r.id, r.customer_id, r.delivery_date;

  return jsonb_build_object('created', true, 'batch_id', b);
end $$;
notify pgrst,'reload schema';
commit;
