begin;
create table voice_variants(
 id uuid primary key default gen_random_uuid(),business_id uuid not null references businesses,
 customer_id uuid not null references customers on delete cascade,
 spelling text not null check(char_length(spelling) between 2 and 100),
 confirmed_by uuid not null default auth.uid(), confirmed_at timestamptz not null default now());
create unique index unique_variant on voice_variants(business_id,lower(trim(spelling)));
create index variants_for_customer on voice_variants(customer_id);
alter table voice_variants enable row level security;
revoke all on voice_variants from public,anon,authenticated;
grant select,delete on voice_variants to authenticated;
grant insert(business_id,customer_id,spelling) on voice_variants to authenticated;
create policy variant_read on voice_variants for select to authenticated using(is_member(business_id));
create policy variant_add on voice_variants for insert to authenticated with check(is_owner(business_id) and confirmed_by=auth.uid());
create policy variant_remove on voice_variants for delete to authenticated using(is_owner(business_id));
create function public.guard_variant() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare c customers;
begin
 select * into c from customers where id=new.customer_id and business_id=new.business_id;
 new.spelling:=regexp_replace(trim(new.spelling),'[[:space:]]+',' ','g');
 if c.id is null or array_length(regexp_split_to_array(trim(c.name),'[[:space:]]+'),1)<>array_length(string_to_array(new.spelling,' '),1)
 or exists(select from customers where business_id=new.business_id and lower(trim(name))=lower(new.spelling))
 then raise exception 'Use a unique confirmed full name'; end if;
 return new;
end $$;
create trigger guard_variant before insert on voice_variants for each row execute function guard_variant();
-- Check the number of visible registrations again inside the save transaction.
alter function save_delivery(uuid,int,text,jsonb,text,text,text,jsonb,text) rename to guarded_sale;
revoke all on function guarded_sale(uuid,int,text,jsonb,text,text,text,jsonb,text) from public,anon,authenticated;
create function public.save_delivery(p_delivery uuid,p_version int,p_status text,p_items jsonb default '[]',p_message text default null,
 p_mode text default 'regular',p_source text default 'manual',p_expected jsonb default null,p_reason text default null,
 p_directory_count int default null,p_name text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare b uuid; c uuid;
begin
 if p_source='voice' then
  select business_id,customer_id into b,c from delivery_records where id=p_delivery;
  if not is_member(b) then raise exception 'Not allowed'; end if;
  perform 1 from customers where id=c and name=p_name for no key update;
  if not found or p_directory_count is distinct from (select count(*)::int from customers where business_id=b
  and (is_manager(b) or assigned_worker is null or assigned_worker=auth.uid()))
  then raise exception 'STALE: refresh the customer directory'; end if;
 end if;
 return guarded_sale(p_delivery,p_version,p_status,p_items,p_message,p_mode,p_source,p_expected,p_reason);
end $$;
revoke all on function save_delivery(uuid,int,text,jsonb,text,text,text,jsonb,text,int,text) from public,anon;
grant execute on function save_delivery(uuid,int,text,jsonb,text,text,text,jsonb,text,int,text) to authenticated;
commit;
