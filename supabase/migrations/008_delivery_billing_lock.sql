-- Serialise delivery saves with bill generation. Forward-only, run once after 007. Changes no data.
-- Lock order everywhere: customer row(s) first, then delivery records / demo batch, then products.
begin;
-- The 007 function keeps all validation and pricing; it is now internal only.
alter function public.save_delivery(uuid,integer,text,jsonb,text) rename to save_delivery_locked;
revoke all on function public.save_delivery_locked(uuid,integer,text,jsonb,text) from public, anon, authenticated;

create function public.save_delivery(p_delivery uuid, p_version integer, p_status text, p_items jsonb default '[]', p_message text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare r delivery_records; begin
  select * into r from delivery_records where id = p_delivery;
  if r.id is null or not is_member(r.business_id) then raise exception 'Not allowed'; end if;   -- outsiders never take a lock
  -- Same row generate_monthly_bill() locks. NO KEY UPDATE conflicts with it but not with foreign-key checks.
  perform 1 from customers where id = r.customer_id for no key update;
  return save_delivery_locked(p_delivery, p_version, p_status, p_items, p_message);   -- its bill check now sees any committed bill
end $$;
revoke all on function public.save_delivery(uuid,integer,text,jsonb,text) from public, anon;
grant execute on function public.save_delivery(uuid,integer,text,jsonb,text) to authenticated;

-- Demo removal deleted deliveries before customers (the reverse order): take its customer locks first.
alter function public.remove_demo_data(uuid) rename to remove_demo_data_locked;
revoke all on function public.remove_demo_data_locked(uuid) from public, anon, authenticated;
create function public.remove_demo_data(p_business uuid) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not is_owner(p_business) then raise exception 'Only the business owner can remove demo data'; end if;
  perform 1 from customers where business_id = p_business and demo_batch_id is not null order by id for update;
  return remove_demo_data_locked(p_business);
end $$;
revoke all on function public.remove_demo_data(uuid) from public, anon;
grant execute on function public.remove_demo_data(uuid) to authenticated;
commit;
