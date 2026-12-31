// Delivery form logic. The server (save_delivery) is the authority on prices; this only previews them.
import { lineAmount, toStoredQty } from './logic.ts';
export type Unit = 'ml' | 'packet';
export interface Product { routeHidden?: boolean; packet_ml?: number | null; brand?: string | null; category?: string | null; id: string; name: string; unit: Unit; price_paise: number; active: boolean; demo_batch_id: string | null }
export interface Plan { custom_price: boolean; customer_id: string; product_id: string; price_paise: number; start_date: string; end_date: string | null }
export interface Saved { name_at_delivery?: string | null; packet_ml_at_delivery?: number | null; product_id: string; planned_qty: number; actual_qty: number; rate_paise: number; unit: Unit; priced_at?: string | null }
export interface Line { product_id: string; qty: string }
const shown = (n: number, u: Unit) => String(u === 'ml' ? n / 1000 : n);

export function prefill(status: string, items: Saved[]): Line[] {
  return items.map(i => ({ product_id: i.product_id, n: status === 'DELIVERED' ? i.actual_qty : i.planned_qty, unit: i.unit }))
    .filter(x => x.n > 0).map(x => ({ product_id: x.product_id, qty: shown(x.n, x.unit) }));
}
/** Price locked on a DELIVERED record, else a special customer price, else the current product price. */
export function rateFor(productId: string, customerId: string, date: string, status: string, items: Saved[], plans: Plan[], products: Product[]): number {
  const saved = items.find(i => i.product_id === productId);
  if (status === 'DELIVERED' && saved && (saved.actual_qty > 0 || saved.priced_at)) return saved.rate_paise;
  const plan = plans.filter(p => p.customer_id === customerId && p.product_id === productId && p.start_date <= date && (!p.end_date || p.end_date >= date))
    .sort((a, b) => b.start_date.localeCompare(a.start_date))[0];
  return plan?.custom_price ? plan.price_paise : products.find(p => p.id === productId)?.price_paise ?? 0;
}
/** Throws on an empty form, a duplicate product or a bad quantity. */
export function toPayload(lines: Line[], products: Product[]): { product_id: string; qty: number }[] {
  if (!lines.length || new Set(lines.map(l => l.product_id)).size !== lines.length) throw new Error('bad');
  return lines.map(l => {
    const p = products.find(x => x.id === l.product_id); if (!p || l.qty.trim() === '') throw new Error('bad');
    const qty = toStoredQty(Number(l.qty), p.unit); if (!(qty > 0) || qty > 99999 || (p.unit === 'ml' && Number(l.qty) !== qty / 1000)) throw new Error('bad');
    return { product_id: p.id, qty };
  });
}
export function previewAmount(line: Line, rate: number, unit: Unit): number {
  try { return lineAmount(toStoredQty(Number(line.qty), unit), rate, unit); } catch { return 0; }
}
