import {
  nameText,
  genericMilk,
  singlePlanned,
  closestNames,
  useDailyQuantity,
  directName,
  parseCommand,
  parseOrder,
  hasProduct,
  productMatches,
  voiceLine,
} from './voice.ts';
import { rateFor, toPayload, type Plan, type Product } from './delivery.ts';
import { eligible, type Row } from './deliveryRows.ts';
import { buildMessageItems, lineAmount } from './logic.ts';

export type DirectoryEntry = {
  id: string;
  name: string;
  active?: boolean;
  resume_on?: string | null;
  paused_from?: string | null;
  voice_alias?: string | null;
  voice_variants?: { id: string; spelling: string }[];
  assigned_worker?: string | null;
  demo_batch_id?: string | null;
};
// The customer register prevents an unscheduled person from being mistaken
// for a similar name on the delivery list. Only a real stop can be saved.
export function routeMatch(rows: Row[], directory: DirectoryEntry[], spoken: string) {
  const ids = new Set(rows.map((r) => r.customer_id));
  const pool: { customers: { name: string }; stop?: Row; entry?: DirectoryEntry }[] = rows.map((stop) => ({
    customers: stop.customers,
    stop,
  }));
  for (const c of directory) if (!ids.has(c.id)) pool.push({ customers: c, entry: c });
  const result = closestNames(pool, spoken);
  const aliases = directory.filter(
    (c) =>
      (c.voice_alias || c.voice_variants?.length) &&
      [c.voice_alias, ...(c.voice_variants ?? []).map((v) => v.spelling)].some(
        (v) =>
          v &&
          v.trim().split(/\s+/).length === c.name.trim().split(/\s+/).length &&
          nameText(v) === nameText(spoken),
      ),
  );
  const alias =
    aliases.length === 1
      ? pool.find((x) => (x.stop?.customer_id ?? x.entry?.id) === aliases[0].id)
      : undefined;
  const conflict = aliases.length > 1 || (!!alias && result.rows.some((x) => x !== alias));
  const chosen = conflict ? undefined : (alias ?? result.winner);
  return {
    confidence: alias && !conflict ? 1 : result.confidence,
    gap: result.gap,
    alias: !!alias && !conflict,
    winner: chosen?.stop,
    entry: chosen?.entry,
    offRoute: !!chosen && !chosen.stop,
    tied: conflict || result.tied,
    rows: result.rows.flatMap((m) => (m.stop ? [m.stop] : [])),
    names: result.rows,
  };
}
export type Catalogue = {
  directory?: DirectoryEntry[];
  rows: Row[];
  products: Product[];
  plans: Plan[];
  date: string;
  canEdit: (row: Row) => boolean;
};
// A person's last name can also be a brand. Check the whole registered
// name before treating the last word as a product. Never choose between
// two valid readings automatically.
export function registeredOrder(
  raw: string,
  { products, rows, directory = [] }: Pick<Catalogue, 'products' | 'rows' | 'directory'>,
) {
  // A bare "done" is only meaningful in route context with a registered full name.
  if (/ done[.!]?$/i.test(raw) && !parseOrder(raw, products)) {
    const full = raw.replace(/ done[.!]?$/i, '');
    if (rows.some((r) => directName(r.customers.name, full))) raw = full + ' delivered';
  }
  const parsed = parseOrder(raw, products);
  if (!parsed?.product) return parsed;
  const original = parseCommand(raw);
  if (!original || original.name === parsed.name) return parsed;
  const exists = (name: string) =>
    directory.some((c) => directName(c.name, name)) || rows.some((r) => directName(r.customers.name, name));
  if (!exists(original.name)) return parsed;
  const shorter = routeMatch(rows, directory, parsed.name);
  return shorter.winner || shorter.entry || shorter.tied ? null : original;
}
export function autoDelivery(raw: string, ctx: Catalogue) {
  const r = resolveDelivery(raw, ctx);
  // This convenience method must not return a ready-to-submit order for a
  // short changed first name. Live recognition uses the full decision policy.
  if (typeof r.match !== 'string' && r.cmd && !r.resolved.alias) {
    const a = nameText(r.match.row.customers.name).split(' ')[0],
      b = nameText(r.cmd.name).split(' ')[0];
    if (a !== b && a.length === b.length && a.length <= 4 && !directName(a, b)) return 'name';
  }
  return r.match;
}
// Reuse one full-name lookup for validation, duplicate detection and voice
// feedback. Do not cache across route refreshes or business changes.
export function resolveDelivery(raw: string, ctx: Catalogue) {
  let cmd = registeredOrder(raw, ctx);
  let resolved = routeMatch(ctx.rows, ctx.directory ?? [], cmd?.name ?? raw);
  // A location suffix can distinguish two identical full names. Require one
  // exact location match and never replace another valid full-name reading.
  if (cmd && !resolved.winner && !resolved.entry && !resolved.tied) {
    const words = cmd.name.split(' ');
    for (let i = words.length - 1; i > 0; i--) {
      const full = words.slice(0, i).join(' '),
        place = words.slice(i).join(' ');
      if (
        !ctx.rows.some((r) => [r.customers.area, r.customers.address].some((s) => s && nameText(s) === place))
      )
        continue;
      const people = routeMatch(ctx.rows, ctx.directory ?? [], full);
      if (!people.tied || people.names.some((m) => m.entry && directName(m.customers.name, full))) continue;
      const exact = people.rows.filter((r) => directName(r.customers.name, full));
      const specific = exact.filter((r) =>
        [r.customers.area, r.customers.address].some((s) => s && nameText(s) === place),
      );
      if (exact.length > 1 && specific.length === 1) {
        cmd = { ...cmd, name: full };
        resolved = { ...people, winner: specific[0], tied: false };
        break;
      }
    }
  }
  const match = cmd ? validateDelivery(cmd, resolved, ctx) : ('format' as const);
  return { cmd, resolved, match };
}
function validateDelivery(
  parsed: NonNullable<ReturnType<typeof registeredOrder>>,
  result: ReturnType<typeof routeMatch>,
  { products, plans, date, canEdit }: Catalogue,
) {
  if (result.offRoute) {
    if (result.entry?.active === false) return 'disabledCustomer';
    if (
      result.entry?.paused_from &&
      result.entry.paused_from <= date &&
      (!result.entry.resume_on || date < result.entry.resume_on)
    )
      return 'pausedCustomer';
    return 'unscheduled';
  }
  const row = result.winner;
  if (!row) return result.tied ? 'name' : !parsed.name.includes(' ') ? 'full' : 'missing';
  if (!canEdit(row)) return 'blocked';
  if (row.status === 'DELIVERED') return 'already';
  if (!row.customers.active) return 'disabledCustomer';
  if (
    row.customers.paused_from &&
    row.customers.paused_from <= date &&
    (!row.customers.resume_on || date < row.customers.resume_on)
  )
    return 'pausedCustomer';
  if (!eligible(row, date)) return 'blocked';
  if (row.planProblem && (parsed.usual || genericMilk(parsed))) return row.planProblem;
  const command = useDailyQuantity(parsed, row.delivery_items);
  const planned = singlePlanned(row.delivery_items);
  const generic = genericMilk(command);
  if (
    !planned &&
    row.delivery_items.filter((i) => i.planned_qty > 0).length > 1 &&
    (generic || command.usual)
  )
    return 'manyPlans';
  if (!hasProduct(command) && (!generic || !planned)) return 'brand';
  if (command.usual && !planned) return 'brand';
  const matching = products.filter(
    (p) =>
      p.active &&
      (!p.routeHidden || p.id === planned) &&
      (!command.usual || p.id === planned) &&
      p.demo_batch_id === row.demo_batch_id &&
      (generic ? p.id === planned : productMatches(p, command.product)),
  );
  if (!matching.length) return generic ? 'brand' : 'product';
  // A type such as cow can cover multiple sizes. Only use a planned item
  // if it also matches the spoken type. Never substitute a conflicting brand.
  const product = matching.length === 1 ? matching[0] : matching.find((p) => p.id === planned);
  if (!product) return 'multiple';
  if (row.delivery_items.filter((i) => i.planned_qty > 0).length > 1) return 'manyPlans';
  const line = voiceLine(command, product);
  if (!line) return 'size';
  const [item] = toPayload([line], [product]);
  const rate = rateFor(product.id, row.customer_id, date, row.status, row.delivery_items, plans, products);
  const msg = buildMessageItems(
    {
      customerName: row.customers.name,
      deliveredAt: date + 'T06:00:00+05:30',
      items: [{ name: product.name, qty: item.qty, unit: product.unit }],
    },
    row.customers.language ?? 'en',
  );
  return {
    row,
    product,
    qty: item.qty,
    amount: lineAmount(item.qty, rate, product.unit),
    params: {
      p_delivery: row.id,
      p_version: row.version,
      p_status: 'DELIVERED',
      p_message: msg,
      p_items: [
        {
          ...item,
          rate,
          unit: product.unit,
          packet_ml: product.unit === 'packet' ? (product.packet_ml ?? null) : null,
        },
      ],
    },
  };
}
