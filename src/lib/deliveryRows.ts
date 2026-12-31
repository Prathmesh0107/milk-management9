import type { Lang, Status } from './logic';
import type { Product, Saved } from './delivery';
import type { WaLog } from './whatsapp';

interface Cust {
  name: string;
  phone: string;
  whatsapp: string;
  address: string;
  area: string | null;
  language: Lang;
  instructions: string | null;
  active: boolean;
  resume_on?: string|null; assigned_worker?:string|null; route_order?:number|null;
  paused_from: string | null;
}
export interface Row {
  planProblem?: 'mismatch' | 'inactive';
  id: string;
  customer_id: string;
  worker_id: string | null;
  demo_batch_id: string | null;
  status: Status;
  version: number;
  delivered_at: string | null;
  customers: Cust;
  delivery_items: (Saved & { id: string; products: { name: string } })[];
  whatsapp_logs: WaLog | WaLog[] | null;
}
export const logOf = (r: Row): WaLog | null =>
  Array.isArray(r.whatsapp_logs) ? (r.whatsapp_logs[0] ?? null) : r.whatsapp_logs;
export const nice = (name: string) => name.replace(/^Demo: /, '');
export const stopLabel = (r: Row) =>
  [r.customers.name, r.customers.area, r.customers.address, r.customers.phone.slice(-4)]
    .filter(Boolean)
    .join(' · ');
export const stopKey = (r: Row) => r.id + '/' + r.version;
export const productLabel = (p: Product) => {
  const size =
    p.unit === 'packet' && p.packet_ml && !/\d\s*(?:ml|l|litre|liter)\b/i.test(p.name) ? p.packet_ml + ' ml' : '';
  return [p.brand, nice(p.name), size].filter(Boolean).join(' · ');
};
export const eligible = (r: Row, date: string) =>
  r.status === 'PENDING' && r.customers.active && (!r.customers.paused_from || r.customers.paused_from > date || !!r.customers.resume_on && date>=r.customers.resume_on) && (r.customers.assigned_worker===undefined || r.customers.assigned_worker===r.worker_id);
