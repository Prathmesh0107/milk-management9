import type { Plan, Product } from './delivery';
import type { Row } from './deliveryRows';


// Fetch only plans effective on the selected business date. Existing delivered
// lines always remain authoritative. Rebuild only pending defaults, in memory.
export type DayPlan = Plan & { daily_qty: number };
export function dayPlans(records: Row[], catalogue: Product[], plans: DayPlan[]) {
  const byProduct = new Map(catalogue.map((p) => [p.id, p]));
  const byCustomer = new Map<string, Map<string, DayPlan>>();
  for (const plan of plans) {
    if (!(plan.daily_qty > 0)) continue;
    const group = byCustomer.get(plan.customer_id) ?? new Map<string, DayPlan>();
    // Newest period first, same precedence as server-side price selection.
    if ((group.get(plan.product_id)?.start_date ?? "") < plan.start_date) group.set(plan.product_id, plan);
    byCustomer.set(plan.customer_id, group);
  }
  const rows = records.map((row) => {
    if (row.status !== 'PENDING') return row.delivery_items.some(i=>i.name_at_delivery)
      ? {...row,delivery_items:row.delivery_items.map(i=>i.name_at_delivery?{...i,products:{name:i.name_at_delivery}}:i)} : row;
    const plans = byCustomer.get(row.customer_id);
    const lines = plans
      ? [...plans.values()].map((plan) => {
          const product = byProduct.get(plan.product_id);
          const prior = row.delivery_items.find((i) => i.product_id === plan.product_id);
          if (!product || product.demo_batch_id !== row.demo_batch_id) return null;
          return {
            id: prior?.id ?? 'plan-' + product.id,
            product_id: product.id,
            products: { name: product.name },
            planned_qty: plan.daily_qty,
            actual_qty: 0,
            unit: product.unit,
            rate_paise: plan.custom_price ? plan.price_paise : product.price_paise,
          };
        })
      : [];
    const available = lines
      .filter((line) => {
        if (!line || !line.planned_qty) return false;
        const p = byProduct.get(line.product_id);
        return p?.active && p.unit === line.unit && p.demo_batch_id === row.demo_batch_id;
      })
      .filter((line) => line !== null);
    // Do not silently use the remaining line if a product is missing or
    // belongs to a different data batch.
    const invalid = lines.some(
      (line) =>
        !line ||
        (line.planned_qty > 0 &&
          (!byProduct.has(line.product_id) ||
            byProduct.get(line.product_id)?.demo_batch_id !== row.demo_batch_id ||
            byProduct.get(line.product_id)?.unit !== line.unit)),
    );
    return {
      ...row,
      delivery_items: invalid ? row.delivery_items : available,
      planProblem: invalid
        ? ('mismatch' as const)
        : !available.length && lines.some((l) => l?.planned_qty)
          ? ('inactive' as const)
          : undefined,
    };
  });
  // Route presets restrict new sales, not the active products already planned.
  const products = catalogue;
  return { products, rows };
}
