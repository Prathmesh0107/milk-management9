begin;
create or replace function public.save_delivery(p_delivery uuid,p_version int,p_status text,p_items jsonb default '[]',p_message text default null,
 p_mode text default 'regular',p_source text default 'manual',p_expected jsonb default null,p_reason text default null,
 p_directory_count int default null,p_name text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare b uuid; c uuid;
begin
 -- Recheck the live assignment under the same customer lock used for changes.
 select r.business_id,r.customer_id into b,c
 from delivery_records r join customers k on k.id=r.customer_id and k.business_id=r.business_id
 where r.id=p_delivery and can_visit(r.business_id,r.customer_id)
 and (is_manager(r.business_id) or r.worker_id is null or r.worker_id=auth.uid())
 for no key update of k;
 if not found or not can_visit(b,c) then raise exception 'Not allowed'; end if;
 if p_source='voice' then
  perform 1 from customers where id=c and name=p_name for no key update;
  if not found or p_directory_count is distinct from (select count(*)::int from customers where business_id=b
  and (is_manager(b) or assigned_worker is null or assigned_worker=auth.uid()))
  then raise exception 'STALE: refresh the customer directory'; end if;
 end if;
 return guarded_sale(p_delivery,p_version,p_status,p_items,p_message,p_mode,p_source,p_expected,p_reason);
end $$;

create or replace function public.correct_delivery(p_source uuid,p_version int,p_target uuid default null,p_target_version int default null,
 p_rates jsonb default '{}',p_message text default null,p_reason text default null) returns jsonb
 language plpgsql security definer set search_path=public,pg_temp as $$
declare resp jsonb; r delivery_records;
begin
 select * into r from delivery_records where id=p_source;
 if not found or not can_visit(r.business_id,r.customer_id) then raise exception 'Not allowed'; end if;
 perform 1 from customers c join delivery_records d on d.customer_id=c.id
  where d.business_id=r.business_id and d.id in (p_source,p_target) order by c.id for no key update of c;
 if not can_visit(r.business_id,r.customer_id) or (p_target is not null and not exists(
  select from delivery_records d where d.id=p_target and d.business_id=r.business_id and can_visit(d.business_id,d.customer_id)))
 then raise exception 'Not allowed'; end if;
 resp:=correct_pair(p_source,p_version,p_target,p_target_version,p_rates,p_message);
 insert into activity_log(business_id,actor,entity,action,customer_id,source,reason,before_value,after_value)
 values(r.business_id,auth.uid(),'correction',case when p_target is null then 'undo' else 'move' end,r.customer_id,'manual',
 nullif(trim(p_reason),''),to_jsonb(r),jsonb_build_object('destination',p_target,'version',p_version+1));
 return resp;
end $$;

notify pgrst,'reload schema';
commit;
