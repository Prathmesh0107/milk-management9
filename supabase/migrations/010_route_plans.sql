-- Apply after 009. No historical products, prices, or deliveries are rewritten.
begin;
alter table public.customers add column if not exists voice_alias text;
create or replace function public.register_route_customer(p_business uuid,p_customer jsonb,
 p_product uuid,p_qty integer,p_start date,p_end date,p_price integer)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare
 c public.customers; p public.products; cid uuid; did uuid;
 today date:=(now() at time zone 'Asia/Kolkata')::date;
begin
 if auth.uid() is null or not coalesce(public.is_manager(p_business),false) then raise exception 'Not allowed'; end if;
 c:=jsonb_populate_record(null::public.customers,p_customer);
 if nullif(trim(c.name),'') is null or nullif(trim(c.address),'') is null then raise exception 'Invalid customer'; end if;
 if c.assigned_worker is not null and not exists(select from public.business_members where business_id=p_business and user_id=c.assigned_worker)
 then raise exception 'Invalid worker'; end if;
 select * into p from public.products where id=p_product and business_id=p_business and active and demo_batch_id is null for share;
 if not found or p_qty is null or p_qty not between 1 and 99999 or p_start is null or p_end<p_start or p_price<0 then raise exception 'Invalid plan'; end if;
 insert into public.customers(business_id,name,voice_alias,phone,whatsapp,address,area,landmark,language,billing_cycle,billing_method,fixed_fee_paise,assigned_worker,notes,created_by,updated_by)
 values(p_business,c.name,nullif(trim(c.voice_alias),''),c.phone,c.whatsapp,c.address,c.area,c.landmark,coalesce(c.language,'en'),c.billing_cycle,coalesce(c.billing_method,'actual'),c.fixed_fee_paise,c.assigned_worker,c.notes,auth.uid(),auth.uid()) returning id into cid;
 insert into public.customer_product_plans(business_id,customer_id,product_id,daily_qty,price_paise,custom_price,start_date,end_date)
 values(p_business,cid,p.id,p_qty,coalesce(p_price,p.price_paise),p_price is not null,p_start,p_end);
 if p_start<=today and (p_end is null or p_end>=today) then
  insert into public.delivery_records(business_id,customer_id,delivery_date,worker_id)
   values(p_business,cid,today,c.assigned_worker) returning id into did;
  insert into public.delivery_items(business_id,delivery_id,product_id,planned_qty,rate_paise,unit)
   values(p_business,did,p.id,p_qty,coalesce(p_price,p.price_paise),p.unit);
 end if;
 return cid;
end $$;
revoke all on function public.register_route_customer(uuid,jsonb,uuid,integer,date,date,integer) from public,anon;
grant execute on function public.register_route_customer(uuid,jsonb,uuid,integer,date,date,integer) to authenticated;
commit;
