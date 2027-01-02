-- Read-only. Stop on any exception. The final queries return records for owner review.
do $$ begin
 if position('can_visit' in pg_get_functiondef('public.save_delivery(uuid,int,text,jsonb,text,text,text,jsonb,text,int,text)'::regprocedure))=0 or
 to_regprocedure('public.generate_route(uuid,date,uuid,boolean)') is null or
 to_regprocedure('public.route_summary(uuid,date)') is null or
 not exists(select from pg_constraint where conname='one_plan_per_day' and convalidated)
 or to_regclass('public.stock_unassigned') is null then raise exception 'Incomplete upgrade';end if;
 if exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and
 p.proname in ('guarded_sale','commit_checked','save_delivery_locked','correct_pair','stock_check','_compute_bill') and
 (has_function_privilege('authenticated',p.oid,'EXECUTE') or has_function_privilege('anon',p.oid,'EXECUTE')))
 then raise exception 'Unexpected private RPC grants';end if;
 if has_table_privilege('authenticated','public.delivery_items','INSERT') or has_table_privilege('authenticated','public.delivery_records','UPDATE')
 then raise exception 'Unexpected direct delivery write grants';end if;
end $$;
select business_id,count(*) pending_without_items from delivery_records d where status='PENDING'
 and not exists(select from delivery_items where delivery_id=d.id) group by business_id;
select business_id,count(*) legacy_approvals_needing_review from stock_entries where approved_negative and approved_by is null group by business_id;
select business_id,count(*) active_bills,sum(total_paise) total_paise from monthly_bills where status='ACTIVE' group by business_id;
select business_id,count(*) payments,sum(amount_paise) total_paise from active_receipts group by business_id;
select business_id,count(*) delivered_lines,sum(actual_qty) filter(where unit='packet') packets from delivery_items where actual_qty>0 group by business_id;
