-- Run checks/before_011.sql first. No conflict is resolved implicitly.
begin;
create extension if not exists btree_gist;
set local search_path=public,extensions,pg_temp;
lock table customer_product_plans,stock_entries in share row exclusive mode;
do $$ begin
 if exists(select from stock_entries group by business_id,entry_date,product_id,worker_id having count(*)>1)
 or exists(select from customer_product_plans where active and end_date<start_date)
 or exists(select from customer_product_plans a join customer_product_plans b on a.customer_id=b.customer_id and a.product_id=b.product_id
 and a.id<b.id where a.active and b.active and a.start_date<=coalesce(b.end_date,'infinity') and b.start_date<=coalesce(a.end_date,'infinity'))
 then raise exception 'Resolve conflicts in checks/before_011.sql with the owner first'; end if;
end $$;
alter table customer_product_plans add constraint plan_period check(not active or end_date>=start_date),
 add constraint one_plan_per_day exclude using gist(customer_id with =,product_id with =,daterange(start_date,end_date,'[]') with &&) where(active);
create unique index stock_unassigned on stock_entries(business_id,entry_date,product_id) where worker_id is null;
alter table products add unique(business_id,id);
alter table stock_entries add constraint stock_product_tenant foreign key(business_id,product_id) references products(business_id,id);
alter table customer_product_plans add constraint plan_product_tenant foreign key(business_id,product_id) references products(business_id,id);
alter table customers add column resume_on date, add column vacation_note text, add column route_order integer,
 add constraint valid_resume check(resume_on is null or (paused_from is not null and resume_on>paused_from));
alter table businesses add column require_stock boolean not null default false;
alter table delivery_items add column name_at_delivery text;
create index daily_sales on delivery_records(business_id,delivery_date,worker_id,id) where status='DELIVERED';
create index item_by_product on delivery_items(product_id,delivery_id) include(actual_qty) where actual_qty>0;
create index route_plans on customer_product_plans(business_id,customer_id,start_date,end_date) where active;
create index stops_by_customer on delivery_records(customer_id,delivery_date);
create function public.freeze_unit() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if (new.unit,new.packet_ml) is distinct from (old.unit,old.packet_ml) and
 (exists(select from delivery_items where product_id=old.id) or exists(select from customer_product_plans where product_id=old.id)
 or exists(select from stock_entries where product_id=old.id) or exists(select from monthly_bill_items where product_id=old.id))
 then raise exception 'Create a new product for a different size or unit'; end if;
 return new;
end $$;
create trigger immutable_unit before update on products for each row execute function freeze_unit();
create function public.freeze_name() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if new.actual_qty=0 and new.priced_at is null then new.name_at_delivery:=null;
 elsif tg_op='UPDATE' and (old.priced_at is not null or old.actual_qty>0) then new.name_at_delivery:=old.name_at_delivery;
 else select name into new.name_at_delivery from products where id=new.product_id; end if;
 return new;
end $$;
create trigger save_name before insert or update on delivery_items for each row execute function freeze_name();

create function public.plan_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform 1 from customers where id=new.customer_id and business_id=new.business_id for no key update;
 if not found then raise exception 'Invalid customer'; end if;
 if tg_op='UPDATE' and (new.business_id,new.product_id,new.customer_id,new.daily_qty,new.start_date) is distinct from
 (old.business_id,old.product_id,old.customer_id,old.daily_qty,old.start_date) then raise exception 'Schedule a replacement plan'; end if;
 perform 1 from products p join customers c on c.id=new.customer_id where p.id=new.product_id and p.business_id=new.business_id
 and p.demo_batch_id is not distinct from c.demo_batch_id and (tg_op='UPDATE' or p.active) for share of p;
 if not found then raise exception 'Invalid plan product'; end if;
 return new;
end $$;
create trigger plan_guard before insert or update on customer_product_plans for each row execute function plan_guard();

-- The prior id is required when a replacement is intended. Inclusive end dates.
create function public.schedule_plan(p_customer uuid,p_product uuid,p_qty int,p_start date,p_end date,p_special int,p_replace uuid)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare c customers; p products; result uuid;
begin
 select * into c from customers where id=p_customer for no key update;
 if not found or not is_manager(c.business_id) then raise exception 'Not allowed'; end if;
 select * into p from products where id=p_product and business_id=c.business_id and active for share;
 if not found or p_qty not between 1 and 99999 or p_end<p_start or p_special<0 then raise exception 'Invalid plan'; end if;
 if p_replace is not null then
  update customer_product_plans set end_date=case when start_date<p_start then p_start-1 else end_date end,
   active=start_date<p_start where id=p_replace and customer_id=c.id and product_id=p.id and active
   and start_date<=p_start and (end_date is null or end_date>=p_start);
  if not found then raise exception 'Plan changed. Refresh before replacing.'; end if;
 end if;
 insert into customer_product_plans(business_id,customer_id,product_id,daily_qty,start_date,end_date,price_paise,custom_price)
 values(c.business_id,c.id,p.id,p_qty,p_start,p_end,coalesce(p_special,p.price_paise),p_special is not null) returning id into result;
 return result;
end $$;

create function public.generate_route(p_business uuid,p_date date,p_customer uuid default null,p_once boolean default false)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare created int; repaired int; assigned int; manager boolean:=is_manager(p_business);
begin
 if not is_member(p_business) or p_date is null or (p_once and (not manager or p_customer is null)) then raise exception 'Not allowed'; end if;
 perform 1 from customers where business_id=p_business and (p_customer is null or id=p_customer)
 and (manager or assigned_worker is null or assigned_worker=auth.uid()) order by id for no key update;
 perform 1 from products where business_id=p_business order by id for share;
 -- Locking customers serializes bill generation and protects the pending status during repair.
 insert into delivery_records(business_id,customer_id,worker_id,delivery_date)
 select p_business,c.id,c.assigned_worker,p_date from customers c where c.business_id=p_business and c.active
 and (p_customer is null or c.id=p_customer) and (manager or c.assigned_worker is null or c.assigned_worker=auth.uid())
 and (c.paused_from is null or p_date<c.paused_from or p_date>=c.resume_on)
 and (c.assigned_worker is null or exists(select from business_members m where m.business_id=p_business and m.user_id=c.assigned_worker and active))
 and not exists(select from monthly_bills b where b.customer_id=c.id and b.status='ACTIVE' and b.bill_month=date_trunc('month',p_date)::date)
 and (p_once or exists(select from customer_product_plans a join products p on p.id=a.product_id where a.customer_id=c.id and a.active and p.active
 and a.start_date<=p_date and (a.end_date is null or a.end_date>=p_date)))
 on conflict(business_id,customer_id,delivery_date) do nothing;
 get diagnostics created=row_count;
 update delivery_records d set worker_id=c.assigned_worker,version=version+1,updated_at=now() from customers c
 where d.business_id=p_business and d.customer_id=c.id and d.delivery_date=p_date and d.status='PENDING'
 and manager and (p_customer is null or c.id=p_customer) and d.worker_id is distinct from c.assigned_worker
 and not exists(select from monthly_bills b where b.customer_id=c.id and b.status='ACTIVE' and b.bill_month=date_trunc('month',p_date)::date);
 get diagnostics assigned=row_count;
 insert into delivery_items(business_id,delivery_id,product_id,planned_qty,rate_paise,unit)
 select p_business,r.id,p.id,a.daily_qty,case when a.custom_price then a.price_paise else p.price_paise end,p.unit
 from delivery_records r join customers c on c.id=r.customer_id join customer_product_plans a on a.customer_id=c.id join products p on p.id=a.product_id
 where r.business_id=p_business and r.status='PENDING' and r.delivery_date=p_date and (p_customer is null or c.id=p_customer)
 and (manager or r.worker_id is null or r.worker_id=auth.uid()) and r.worker_id is not distinct from c.assigned_worker
 and c.active and (c.paused_from is null or p_date<c.paused_from or p_date>=c.resume_on)
 and a.active and p.active and a.start_date<=p_date and (a.end_date is null or a.end_date>=p_date)
 and not exists(select from monthly_bills b where b.customer_id=c.id and b.status='ACTIVE' and b.bill_month=date_trunc('month',p_date)::date)
 on conflict(delivery_id,product_id) do update set planned_qty=excluded.planned_qty, rate_paise=excluded.rate_paise,unit=excluded.unit
 where delivery_items.actual_qty=0 and delivery_items.priced_at is null and
 (delivery_items.planned_qty,delivery_items.rate_paise,delivery_items.unit) is distinct from (excluded.planned_qty,excluded.rate_paise,excluded.unit);
 get diagnostics repaired=row_count;
 return jsonb_build_object('created',created,'items_written',repaired,'reassigned',assigned);
end $$;
revoke all on function generate_route(uuid,date,uuid,boolean),schedule_plan(uuid,uuid,int,date,date,int,uuid) from public,anon;
grant execute on function generate_route(uuid,date,uuid,boolean),schedule_plan(uuid,uuid,int,date,date,int,uuid) to authenticated;

create or replace function public._compute_bill(p_customer uuid, p_month date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c customers; m_end date := (p_month + interval '1 month' - interval '1 day')::date; lines jsonb; fee integer; has_hist boolean; total integer := 0;
        dd integer; ab integer; sk integer; pend integer; existing uuid;
begin
  select * into c from customers where id = p_customer;
  if c.id is null then raise exception 'Customer not found'; end if;
  if c.billing_cycle <> 'monthly' then raise exception 'Monthly bills are only for monthly customers'; end if;

  -- Only DELIVERED records with actual quantity count. Grouped by product + frozen delivery rate, rounded once per group (half-up, integer arithmetic).
  select coalesce(jsonb_agg(jsonb_build_object('product_id', x.product_id, 'product_name', x.name, 'unit', x.unit, 'packet_ml', x.packet_ml,
           'qty', x.qty, 'rate_paise', x.rate_paise, 'amount_paise', x.amount) order by x.name, x.rate_paise), '[]'::jsonb) into lines
  from (select i.product_id, coalesce(i.name_at_delivery,p.name) as name, i.unit, i.packet_ml_at_delivery as packet_ml, i.rate_paise, sum(i.actual_qty)::integer as qty,
               case when i.unit = 'ml' then ((sum(i.actual_qty)::bigint * i.rate_paise + 500) / 1000)::integer else (sum(i.actual_qty)::bigint * i.rate_paise)::integer end as amount
        from delivery_records r join delivery_items i on i.delivery_id = r.id join products p on p.id = i.product_id
        where r.business_id = c.business_id and r.customer_id = p_customer and r.status = 'DELIVERED'
          and r.delivery_date between p_month and m_end and i.actual_qty > 0
        group by i.product_id, coalesce(i.name_at_delivery,p.name), i.unit, i.packet_ml_at_delivery, i.rate_paise) x;

  select count(*) filter (where status = 'DELIVERED'), count(*) filter (where status = 'ABSENT'), count(*) filter (where status = 'CUSTOMER_SKIP'),
         count(*) filter (where status = 'PENDING' and delivery_date <= ist_today())
    into dd, ab, sk, pend from delivery_records where business_id = c.business_id and customer_id = p_customer and delivery_date between p_month and m_end;

  if c.billing_method = 'actual' then
    select coalesce(sum((l->>'amount_paise')::integer), 0) into total from jsonb_array_elements(lines) l;
  else
    select exists (select 1 from customer_subscriptions where customer_id = p_customer) into has_hist;
    if has_hist then
      select case when s.active then s.amount_paise end into fee from customer_subscriptions s
       where s.customer_id = p_customer and s.effective_from <= m_end order by s.effective_from desc, s.created_at desc limit 1;
    else fee := c.fixed_fee_paise; end if;
    if fee is null or fee <= 0 then raise exception 'No monthly subscription amount is set for this month'; end if;
    total := fee;
  end if;

  select id into existing from monthly_bills where business_id = c.business_id and customer_id = p_customer and bill_month = p_month and status = 'ACTIVE';
  return jsonb_build_object('customer_id', p_customer, 'business_id', c.business_id, 'customer_name', c.name, 'billing_method', c.billing_method, 'bill_month', p_month,
    'delivered_days', dd, 'absent_days', ab, 'skip_days', sk, 'pending_days', pend, 'subscription_paise', case when c.billing_method = 'fixed' then fee end,
    'lines', lines, 'total_paise', total, 'period_closed', m_end < ist_today(), 'existing_bill_id', existing);
end $$;

commit;
