import { directName, nameText, norm, cancelledSpeech } from './voice.ts';
import { resolveDelivery, type Catalogue } from './autoDelivery.ts';

export const thresholds = { auto: 0.9, confirm: 0.75, minGap: 2 };
type Resolution = ReturnType<typeof resolveDelivery>;
export function decision(r: Resolution, limits = thresholds) {
  const { resolved, match, cmd } = r;
  if (!cmd || typeof match === 'string' || resolved.tied) return 'reject';
  if (resolved.alias || directName(match.row.customers.name, cmd.name)) return 'save';
  const words = nameText(match.row.customers.name).split(' '),
    heard = nameText(cmd.name).split(' ');
  // Do not auto-charge a different first name with a single substituted character.
  const dropped =
    words.length === heard.length &&
    words.every((w, i) => w === heard[i] || Math.abs(w.length - heard[i].length) === 1);
  if (resolved.gap >= limits.minGap && resolved.confidence >= limits.auto && dropped && words.length > 1)
    return 'save';
  return resolved.confidence >= limits.confirm && resolved.gap >= limits.minGap ? 'confirm' : 'reject';
}
export const affirmative = (s: string) =>
  !cancelledSpeech(s) && /^(yes|correct|confirm|हो|हां|हाँ|बरोबर|ha|haan|ho)$/.test(norm(s));
export function inspectSpeech(raw: string, ctx: Catalogue, locale: string) {
  const start = performance.now();
  const result = resolveDelivery(raw, ctx);
  const { match, resolved, cmd } = result;
  const action = decision(result);
  return {
    raw,
    normalized: norm(raw),
    recognizer: locale,
    name: cmd?.name ?? null,
    closest: resolved.names.slice(0, 3).map((x) => x.customers.name),
    confidence: Math.round(resolved.confidence * 100),
    margin: Number.isFinite(resolved.gap) ? resolved.gap : null,
    intent: cancelledSpeech(raw) ? 'cancel' : cmd?.usual ? 'regular' : cmd ? 'quantity' : 'unknown',
    plan: resolved.winner?.delivery_items.map((i) => [i.products.name, i.planned_qty, i.unit]),
    product: typeof match === 'string' ? cmd?.product : match.product.name,
    quantity: typeof match === 'string' ? cmd?.qty : match.qty,
    amountINR: typeof match === 'string' ? null : match.amount / 100,
    action,
    reason: typeof match === 'string' ? match : action === 'reject' ? 'confidence' : null,
    processingMs: Math.round((performance.now() - start) * 100) / 100,
  };
}
