import { letterEdits } from './scriptMatch.ts';
import { cancelledSpeech, directName } from './voice.ts';
import { registeredOrder, routeMatch, type Catalogue } from './autoDelivery.ts';
import type { SpeechChoice } from './speech.ts';

// Some engines return several final transcripts. They may disagree on the
// person. Never infer an action, quantity or product from a lower-ranked guess.
export function spokenChoice(choices: SpeechChoice[], ctx: Pick<Catalogue, 'rows' | 'directory' | 'products'>) {
  const first = choices[0];
  if (choices.length < 2) return first;
  const cmd = registeredOrder(first.transcript, ctx);
  if (!cmd) return first;
  if (choices.slice(1).some((alt) => cancelledSpeech(alt.transcript) || /[?？]/.test(alt.transcript))) return null;
  const match = (name: string) => routeMatch(ctx.rows, ctx.directory ?? [], name);
  const primary = match(cmd.name);
  if (primary.tied) return first;
  const registered = (r: ReturnType<typeof match>) => r.winner?.customer_id ?? r.entry?.id;
  let id = registered(primary);
  let chosen = first;
  for (const alt of choices.slice(1)) {
    const other = registeredOrder(alt.transcript, ctx);
    if (!other) continue;
    const found = match(other.name);
    const person = found.winner?.customers ?? found.entry;
    if (!person || !directName(person.name, other.name)) continue;
    const otherId = registered(found);
    if (id && id !== otherId) return null;
    id = otherId;
    if (
      other.usual !== cmd.usual ||
      other.qty !== cmd.qty ||
      other.unit !== cmd.unit ||
      other.product !== cmd.product
    )
      return null;
    if (
      !cmd.name.includes(' ') ||
      registered(primary) ||
      primary.names.length !== 1 ||
      primary.names[0].customers.name !== person.name
    )
      continue;
    // Only repair a close spelling with a second high-confidence reading.
    if ((alt.confidence ?? 0) < 0.7 || (first.confidence ?? 0) < 0.7) continue;
    const a = cmd.name.split(' '),
      b = other.name.split(' ');
    if (letterEdits(cmd.name, other.name) === 1 && a.length === b.length && a.every((w, i) => w[0] === b[i][0]))
      chosen = alt;
  }
  return chosen;
}
