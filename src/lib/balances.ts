import { supabase } from './supabase'; import { fetchAll } from './fetchAll'; import * as D from './dashboard'; import type { Status } from './logic';
export interface RawItem { name_at_delivery?:string|null; packet_ml_at_delivery?: number|null; product_id: string; planned_qty: number; actual_qty: number; rate_paise: number; unit: D.Unit; delivery_records: { delivery_date: string; status: Status; customer_id: string } }
export const ITEM_SEL = 'id,name_at_delivery,product_id,planned_qty,actual_qty,rate_paise,unit,delivery_records!inner(delivery_date,status,customer_id)';
export const toItem = (r: RawItem): D.ItemRow => ({ name_at_delivery:r.name_at_delivery, packet_ml_at_delivery:r.packet_ml_at_delivery, product_id: r.product_id, planned_qty: r.planned_qty, actual_qty: r.actual_qty, rate_paise: r.rate_paise, unit: r.unit,
  delivery_date: r.delivery_records.delivery_date, status: r.delivery_records.status, customer_id: r.delivery_records.customer_id });
export async function loadOutstanding(businessId:string|null): Promise<{total:number;perCustomer:Record<string,number>}> {
 if(!businessId)throw Error('Select a business');
 const {data,error}=await supabase.rpc('outstanding_balances',{p_business:businessId});
 if(error)throw Error(error.message);
 return data;
}
