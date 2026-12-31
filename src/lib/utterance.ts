import type { Recognition, SpeechChoice } from './speech.ts';
import { affirmative } from './voiceSafety.ts';
import { cancelledSpeech, parseCommand } from './voice.ts';

type Event = Parameters<Recognition['onresult']>[0];
type Hooks = {
  choose?: (choices: SpeechChoice[]) => SpeechChoice | null;
  conflict?: () => void;
  trustedPlan?: (text: string) => boolean;
  repeatFinal?: boolean;
  complete: (s: string) => boolean;
  startsName?: (s: string) => boolean;
  startsOrder?: (s: string) => boolean;
  preview: (text: string) => void;
  finish: (text: string, unclear: boolean) => void;
};
const clean = (s: string) =>
  s
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/[.,!?।]+$/u, '');
export function joinSpeech(previous: string, addition: string) {
  const a = previous.trim(),
    b = addition.trim();
  if (!a || !b) return a || b;
  const x = clean(a),
    y = clean(b);
  if (y === x || x.endsWith(' ' + y)) return a;
  if (y.startsWith(x + ' ')) return b;
  // Some mobile engines repeat the last few words of the preceding phrase.
  const left = x.split(' '),
    right = y.split(' ');
  for (let n = Math.min(left.length, right.length); n > 0; n--) {
    if (left.slice(-n).join(' ') === right.slice(0, n).join(' ')) {
      return [a, b.split(/\s+/).slice(n).join(' ')].join(' ').trim();
    }
  }
  return a + ' ' + b;
}

// One instance per user-started listening session, across recognition restarts.
// Final results accumulate, interim results only replace the on-screen preview.
export function utterance(hooks: Hooks) {
  let pending = '',
    draft = '',
    unclear = false,
    closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let borderline = false;
  // Keep a cursor instead of copying every past transcript on each mic event.
  let finalCount = 0,
    firstFinal = '';
  function reset() {
    clearTimeout(timer);
    pending = '';
    draft = '';
    unclear = false;
    borderline = false;
  }
  function flush() {
    const text = pending,
      uncertain = unclear || (borderline && !hooks.trustedPlan?.(text));
    reset();
    if (text && !closed) hooks.finish(text, uncertain);
  }
  function schedule() {
    clearTimeout(timer);
    if (closed) return;
    if (draft) {
      timer = setTimeout(() => {
        if (closed) return;
        const text = joinSpeech(pending, draft);
        reset();
        hooks.finish(text, true);
      }, 4500);
    } else if (pending) {
      const command = parseCommand(pending);
      // Leave room for a trailing brand on short quantity orders.
      timer = setTimeout(
        flush,
        affirmative(pending) || cancelledSpeech(pending) || /[?？]/.test(pending)
          ? 350
          : command?.usual
            ? 350
            : hooks.complete(pending)
              ? 480
              : command
                ? 1050
                : 2700,
      );
    }
  }
  function accept(text: string, confidence?: number) {
    if (!text || closed) return;
    const joined = joinSpeech(pending, text);
    const previous = pending ? parseCommand(pending) : null;
    const separate = pending && joined !== pending && !clean(text).startsWith(clean(pending) + ' ');
    if (separate && !cancelledSpeech(text)) {
      if (previous && (parseCommand(text) || (previous.usual && hooks.startsName?.(text)))) {
        flush();
        if (closed) return;
      } else if (
        !previous &&
        !cancelledSpeech(pending) &&
        hooks.startsOrder?.(text) &&
        !hooks.startsOrder?.(joined)
      ) {
        // A complete retry supersedes an unfinished fragment. Preserve a
        // valid split full name even if the last part is also a customer.
        reset();
      }
    }
    const prev = pending;
    pending = joinSpeech(prev, text);
    if (prev && clean(text).startsWith(clean(prev) + ' ')) {
      unclear = false;
      borderline = false;
    }
    if (confidence !== undefined && confidence > 0 && confidence < 0.7) {
      if (confidence < 0.5) unclear = true;
      else borderline = true;
    }
  }
  function result(e: Event) {
    if (closed) return;
    const rows = e.results;
    // Standard engines send a growing array. Some phones reset to index zero
    // for each new phrase, even with continuous recognition enabled.
    if (
      (hooks.repeatFinal && rows.length === 1 && !pending && !draft && rows[0].isFinal) ||
      rows.length < finalCount ||
      (rows.length === 1 && finalCount === 1 && clean(rows[0][0].transcript) !== firstFinal)
    )
      finalCount = 0;
    draft = '';
    for (let i = finalCount; i < rows.length && !closed; i++) {
      const item = rows[i],
        text = item[0].transcript.trim();
      if (!item.isFinal) {
        draft = joinSpeech(draft, text);
        continue;
      }
      if (i === 0) firstFinal = clean(text);
      finalCount = i + 1;
      // For split speech, conflicting alternatives can veto a save, but
      // only the first reading can complete a previously heard fragment.
      if (hooks.choose && (item.length ?? 0) > 1) {
        const candidates = Array.from({ length: Math.min(item.length!, 4) }, (_, j) => item[j]);
        const choice = pending
          ? hooks.choose(
              candidates.map((c) => ({ transcript: joinSpeech(pending, c.transcript), confidence: c.confidence })),
            )
          : hooks.choose(candidates);
        if (!choice) {
          reset();
          hooks.conflict?.();
          continue;
        }
        if (pending) accept(text, item[0].confidence);
        else accept(choice.transcript.trim(), choice.confidence);
      } else accept(text, item[0].confidence);
    }
    if (!closed && (pending || draft)) {
      hooks.preview(joinSpeech(pending, draft));
      schedule();
    }
  }
  return {
    result,
    restart() {
      finalCount = 0;
      firstFinal = '';
    },
    cancel() {
      closed = true;
      reset();
    },
    hasText() {
      return !!(pending || draft);
    },
  };
}
