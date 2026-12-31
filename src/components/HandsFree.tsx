import { affirmative, decision, inspectSpeech } from '../lib/voiceSafety';
import { lineAmount } from '../lib/logic';
import { spokenChoice } from '../lib/spokenNames';
import { utterance } from '../lib/utterance';
import { cancelledSpeech, directName, retryOrder, hasProduct } from '../lib/voice';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Mic, Square, Undo2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  registeredOrder,
  routeMatch,
  autoDelivery,
  resolveDelivery,
  type Catalogue,
  type DirectoryEntry,
} from '../lib/autoDelivery';
import { speechEngine, locales, type Recognition } from '../lib/speech';
import { todayIST } from '../lib/supabase';
import { formatQtyShort, uiLang } from '../lib/ui';
import { nice } from '../lib/deliveryRows';
import { money } from './DeliveryTotals';
import type { Request } from './DeliveryReview';

type Props = Catalogue & {
  active: boolean;
  setActive: (on: boolean) => void;
  blocked: boolean;
  busy: boolean;
  clear: () => void;
  send: (req: Request) => Promise<boolean | string | { already: true } | { saved: number }>;
  refresh: () => Promise<Pick<Catalogue, 'rows' | 'products' | 'directory' | 'plans'> | undefined>;
  prepareStop: (customer: DirectoryEntry) => Promise<boolean>;
  saveError: string;
};
type Receipt = { id: string; version: number; label: string };
export default function HandsFree(props: Props) {
  const { t, i18n } = useTranslation();
  const [locale, setLocale] = useState(uiLang(i18n.language) + '-IN');
  const [issue, setIssue] = useState('');
  const [testing, setTesting] = useState(false);
  const [preview, setPreview] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [detail, setDetail] = useState('');
  const [count, setCount] = useState(0);
  const [heard, setHeard] = useState('');
  const pending = useRef<{ raw: string; id: string; version: number; label: string; until: number } | null>(
    null,
  );
  const [question, setQuestion] = useState('');
  const [diagnostics, setDiagnostics] = useState('');
  const [audio, setAudio] = useState(() => localStorage.getItem('spoken') === '1');
  const resume = useRef<() => void>(() => {});
  const speaking = useRef(false);
  function speak(text: string) {
    if (
      !audio ||
      !window.speechSynthesis ||
      !window.SpeechSynthesisUtterance ||
      queue.current.length ||
      buffer.current?.hasText()
    )
      return;
    const token = session.current;
    const old = engine.current;
    engine.current = null;
    window.clearTimeout(retry.current);
    speaking.current = true;
    try {
      old?.abort();
    } catch {}
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = locale;
    const finish = () => {
      if (token !== session.current || !speaking.current) return;
      speaking.current = false;
      window.clearTimeout(retry.current);
      retry.current = window.setTimeout(() => resume.current(), 250);
    };
    utter.onend = finish;
    utter.onerror = finish;
    retry.current = window.setTimeout(() => {
      window.speechSynthesis.cancel();
      stop('paused');
    }, 12000);
    window.speechSynthesis.speak(utter);
  }
  const latest = useRef(props);
  const session = useRef(0),
    engine = useRef<Recognition | null>(null);
  const retry = useRef<number | undefined>(undefined);
  const queue = useRef<string[]>([]),
    writing = useRef(false);
  const completed = useRef(new Set<string>());
  const buffer = useRef<ReturnType<typeof utterance> | null>(null);
  const Speech = speechEngine();
  useLayoutEffect(() => {
    latest.current = props;
  });
  const [assembling, setAssembling] = useState(false);
  function release() {
    buffer.current?.cancel();
    buffer.current = null;
    session.current++;
    pending.current = null;
    if (speaking.current) {
      speaking.current = false;
      window.speechSynthesis?.cancel();
    }
    queue.current = [];
    window.clearTimeout(retry.current);
    const old = engine.current;
    engine.current = null;
    try {
      old?.abort();
    } catch {
      /* already closed */
    }
  }
  function stop(reason = '') {
    release();
    setAssembling(false);
    setPreview('');
    latest.current.setActive(false);
    setIssue(reason);
  }
  useLayoutEffect(() => () => release(), []);
  useEffect(() => {
    if (!props.active) return;
    if (props.blocked) {
      stop(props.saveError ? 'load' : 'paused');
      return;
    }
    const hide = () => {
      if (document.hidden) stop('paused');
    };
    const leave = () => stop('paused');
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', leave);
    };
  }, [props.active, props.blocked]);

  async function processCommands(id: number, dryRun: boolean) {
    if (writing.current) return;
    writing.current = true;
    try {
      while (queue.current.length && id === session.current) {
        const ctx = latest.current;
        if (document.hidden || ctx.blocked || todayIST() !== ctx.date) {
          stop('paused');
          return;
        }
        let raw = queue.current.shift()!;
        const candidate = pending.current;
        const accepted = candidate && candidate.until > Date.now() && affirmative(raw);
        pending.current = null;
        setQuestion('');
        if (accepted) raw = candidate.raw;
        if (dryRun) setDiagnostics(JSON.stringify(inspectSpeech(raw, ctx, locale), null, 2));
        setHeard(raw);
        if (cancelledSpeech(raw) || /[?？]/.test(raw)) {
          setIssue('cancelled');
          speak(t('ui.auto.cancelled'));
          continue;
        }
        let source: Catalogue = ctx;
        let { match, cmd, resolved } = resolveDelivery(raw, source);
        const initialName = resolved.winner?.customers.name;
        if (
          !dryRun &&
          // Re-check approximate matches against fresh registrations so an old
          // near-match cannot steal a new customer's order.
          ((cmd && initialName && !directName(initialName, cmd.name)) ||
            match === 'name' ||
            match === 'full' ||
            match === 'disabledCustomer' ||
            match === 'pausedCustomer' ||
            match === 'unscheduled' ||
            match === 'missing' ||
            match === 'brand' ||
            match === 'inactive' ||
            match === 'manyPlans')
        ) {
          // A customer or plan may have been added after the last list fetch.
          const refreshed = await ctx.refresh();
          if (id !== session.current) return;
          if (!refreshed || document.hidden || latest.current.blocked || todayIST() !== ctx.date) {
            stop('load');
            return;
          }
          source = { ...ctx, ...refreshed };
          ({ match, cmd, resolved } = resolveDelivery(raw, source));
        }
        setHeard(raw);
        const entry = resolved.entry;
        if (match === 'unscheduled' && entry && cmd) {
          setDetail(entry.name);
          const effective = source.plans.filter((p) => p.customer_id === entry.id);
          if (!effective.length) {
            setIssue('noPlan');
            continue;
          }
          const valid = effective.filter((l) =>
            source.products.some(
              (p) => p.id === l.product_id && p.active && p.demo_batch_id === entry.demo_batch_id,
            ),
          );
          if (
            effective.some(
              (l) =>
                !source.products.some(
                  (p) => p.id === l.product_id && p.demo_batch_id === entry.demo_batch_id,
                ),
            )
          ) {
            setIssue('mismatch');
            continue;
          }
          if (!valid.length) {
            setIssue('inactive');
            continue;
          }
          if (dryRun || !entry.active || !directName(entry.name, cmd.name)) {
            setIssue('unscheduled');
            continue;
          }
          // The plan may have been added after registration. Generate just
          // this one missing stop, then re-read the definitive row and version.
          const prepared = await ctx.prepareStop(entry);
          if (id !== session.current) return;
          if (!prepared) {
            setIssue('blocked');
            continue;
          }
          const current = await ctx.refresh();
          if (id !== session.current) return;
          if (!current || document.hidden || latest.current.blocked || todayIST() !== ctx.date) {
            stop('load');
            return;
          }
          source = { ...ctx, ...current };
          ({ match, cmd, resolved } = resolveDelivery(raw, source));
          if (resolved.winner?.customer_id !== entry.id) {
            setIssue(resolved.tied ? 'name' : 'unscheduled');
            continue;
          }
        }
        const target = resolved.winner;
        const registered = target?.customers ?? resolved.entry;
        if (registered) setDetail(registered.name);
        if (
          !cmd &&
          registered &&
          directName(registered.name, raw) &&
          target?.status !== 'DELIVERED' &&
          !(target && completed.current.has(target.id))
        ) {
          setIssue(
            registered.active === false
              ? 'disabledCustomer'
              : registered.paused_from && registered.paused_from <= source.date
                ? 'pausedCustomer'
                : 'recognized',
          );
          continue;
        }
        if (
          match === 'brand' &&
          target &&
          !target.delivery_items.some((i) => i.planned_qty > 0) &&
          !source.plans.some((p) => p.customer_id === target.customer_id)
        ) {
          setIssue('noPlan');
          continue;
        }

        if (
          target &&
          source.canEdit(target) &&
          (target.status === 'DELIVERED' || completed.current.has(target.id))
        ) {
          const saved = target.delivery_items.filter((i) => i.actual_qty > 0);
          const who = [
            target.customers.name,
            ...saved.map((i) => formatQtyShort(i.actual_qty, i.unit, uiLang(i18n.language))),
            ...(saved.length
              ? [money(saved.reduce((s, i) => s + lineAmount(i.actual_qty, i.rate_paise, i.unit), 0))]
              : []),
          ].join(' · ');
          setDetail(who);
          speak(t('ui.auto.already', { name: who }));
          setIssue('already');
          continue;
        }
        if (typeof match === 'string') {
          setIssue(match);
          if (!dryRun) speak(t('ui.auto.' + match, { name: registered?.name ?? '' }));
          continue;
        }
        const { row, product, qty, amount, params } = match;
        if (completed.current.has(row.id)) {
          setDetail(row.customers.name);
          setIssue('already');
          continue;
        }
        setIssue('');
        const label = [
          row.customers.name,
          nice(product.name),
          formatQtyShort(qty, product.unit, uiLang(i18n.language)),
          money(amount),
        ].join(' · ');
        const action = decision({ match, cmd, resolved });
        if (action === 'reject') {
          setIssue('missing');
          continue;
        }
        if (dryRun) {
          setPreview(action === 'confirm' ? t('upgrade.clarify', { name: label }) : label);
          setCount((n) => n + 1);
          continue;
        }
        if (
          accepted &&
          (candidate.id !== row.id || candidate.version !== row.version || candidate.label !== label)
        ) {
          setIssue('check');
          continue;
        }
        if (action === 'confirm' && !accepted) {
          const ask = t('upgrade.clarify', { name: label });
          pending.current = { raw, id: row.id, version: row.version, label, until: Date.now() + 15000 };
          setQuestion(ask);
          speak(ask);
          continue;
        }
        const ok = await ctx.send({
          rpc: 'save_delivery',
          params: {
            ...params,
            p_source: 'voice',
            p_name: row.customers.name,
            p_directory_count: source.directory?.length,
            p_expected: Object.fromEntries(row.delivery_items.map((i) => [i.product_id, i.planned_qty])),
          },
        });
        if (typeof ok === 'object' && 'already' in ok) {
          if (id !== session.current) return;
          setHeard(raw);
          setDetail(row.customers.name);
          setIssue('already');
          continue;
        }
        if (typeof ok === 'string') {
          if (id !== session.current) return;
          queue.current = [];
          setHeard(raw);
          setDetail(row.customers.name + ' · ' + ok);
          setIssue('rejected');
          speak(ok);
          continue;
        }
        if (!ok) {
          if (id === session.current) stop('check');
          return;
        }
        if (id !== session.current) return;
        completed.current.add(row.id);
        speak(t('status.DELIVERED') + ' ' + label);
        setReceipt({ id: row.id, version: typeof ok === 'object' ? ok.saved : row.version + 1, label });
        setCount((n) => n + 1);
        // Let the refreshed delivery list render before resolving another utterance.
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }
    } catch {
      if (id === session.current) stop('check');
    } finally {
      writing.current = false;
    }
  }
  function start(dryRun = false) {
    if (!Speech || engine.current || props.busy || writing.current || props.blocked || document.hidden)
      return;
    const id = ++session.current;
    props.clear();
    setQuestion('');
    setDiagnostics('');
    setTesting(dryRun);
    setPreview('');
    setIssue('');
    setHeard('');
    setReceipt(null);
    setCount(0);
    completed.current.clear();
    props.setActive(true);
    setAssembling(false);
    const phrases = utterance({
      repeatFinal: true,
      choose: (choices) => spokenChoice(choices, latest.current),
      conflict() {
        setPreview('');
        setHeard('');
        setAssembling(false);
        setIssue('differentNames');
      },
      trustedPlan(text) {
        const ctx = latest.current;
        const command = registeredOrder(text, ctx);
        if (!command?.usual || command.product || !command.name.includes(' ')) return false;
        const r = routeMatch(ctx.rows, ctx.directory ?? [], command.name);
        const full = r.winner?.customers.name ?? r.entry?.name;
        return !!full && directName(full, command.name);
      },
      startsName(text) {
        const ctx = latest.current;
        return text.trim().includes(' ') && !!routeMatch(ctx.rows, ctx.directory ?? [], text).winner;
      },
      startsOrder(text) {
        const ctx = latest.current;
        const cmd = registeredOrder(text, ctx);
        if (!cmd) return false;
        const result = routeMatch(ctx.rows, ctx.directory ?? [], cmd.name);
        return !!(result.winner || result.entry);
      },
      complete(text) {
        const cmd = registeredOrder(text, latest.current);
        if (cmd) return hasProduct(cmd);
        const ctx = latest.current;
        const r = routeMatch(ctx.rows, ctx.directory ?? [], text);
        return (
          !!r.winner &&
          ctx.canEdit(r.winner) &&
          (r.winner.status === 'DELIVERED' || completed.current.has(r.winner.id))
        );
      },
      preview(text) {
        setPreview('');
        setHeard(text);
        setIssue('');
        setAssembling(true);
      },
      finish(text, unclear) {
        if (id !== session.current || document.hidden) return;
        setAssembling(false);
        setPreview('');
        setHeard(text);
        if (unclear) {
          setIssue('unclear');
          return;
        }
        if (queue.current.length >= 8) {
          stop('check');
          return;
        }
        queue.current.push(text);
        void processCommands(id, dryRun);
      },
    });
    buffer.current = phrases;
    let rapidEnds = 0;
    function listen() {
      if (id !== session.current || !Speech) return;
      if (document.hidden || latest.current.blocked || todayIST() !== latest.current.date) {
        stop('paused');
        return;
      }
      try {
        const rec = new Speech();
        engine.current = rec;
        rec.continuous = true;
        phrases.restart();
        rec.interimResults = true;
        rec.lang = locale;
        rec.maxAlternatives = 4;
        let next = 0;
        const began = Date.now();
        rec.onresult = (e) => {
          if (engine.current !== rec || id !== session.current || document.hidden) return;
          rapidEnds = 0;
          next++;
          phrases.result(e);
        };
        rec.onerror = (e) => {
          if (rec !== engine.current) return;
          if (['not-allowed', 'service-not-allowed'].includes(e.error)) {
            stop('denied');
            return;
          }
          if (!['network', 'aborted', 'no-speech'].includes(e.error)) {
            stop('device');
            return;
          }
          engine.current = null;
          try {
            rec.abort();
          } catch {
            /* ended */
          }
          if (++rapidEnds > 4) {
            stop('device');
            return;
          }
          setIssue('restart');
          retry.current = window.setTimeout(listen, Math.min(1500, 250 * rapidEnds));
        };
        rec.onend = () => {
          if (rec !== engine.current || session.current !== id) return;
          engine.current = null;
          rapidEnds = Date.now() - began < 1500 && !next ? rapidEnds + 1 : 0;
          if (rapidEnds > 4) {
            stop('device');
            return;
          }
          retry.current = window.setTimeout(listen, 150);
        };
        rec.start();
        setIssue((old) => (old === 'restart' ? '' : old));
      } catch {
        stop('paused');
      }
    }
    resume.current = listen;
    listen();
  }
  async function undo() {
    if (!receipt || props.busy || writing.current) return;
    stop();
    const ok = await props.send({
      rpc: 'correct_delivery',
      params: { p_source: receipt.id, p_version: receipt.version },
    });
    if (ok === true) {
      setReceipt(null);
      setHeard('');
      setCount((n) => Math.max(0, n - 1));
    } else setIssue('check');
  }
  if (!Speech) return null;
  const sample = props.rows.find(
    (r) =>
      r.status === 'PENDING' &&
      props.canEdit(r) &&
      r.customers.active &&
      r.delivery_items.length === 1 &&
      !r.planProblem &&
      !r.customers.paused_from,
  )?.customers.name;
  const failed = ['missing', 'full', 'name', 'unscheduled', 'product'].includes(issue)
    ? registeredOrder(heard, props)
    : null;
  const suggestions = failed
    ? routeMatch(props.rows, props.directory ?? [], failed.name)
        .names.filter((m) => !m.stop || props.canEdit(m.stop))
        .slice(0, 3)
    : [];
  const candidate = suggestions.length === 1 ? suggestions[0].stop : undefined;
  const retryText =
    failed &&
    candidate &&
    (issue === 'missing' ||
      issue === 'full' ||
      (issue === 'product' && /(?:^| )in the world$/.test(failed.product)))
      ? retryOrder(candidate.customers.name, failed)
      : '';
  const checked = retryText ? autoDelivery(retryText, props) : null;
  const prompt = checked && typeof checked !== 'string' && checked.row.id === candidate?.id ? retryText : '';
  const undoable =
    receipt &&
    props.rows.some((r) => r.id === receipt.id && r.status === 'DELIVERED' && r.version === receipt.version);
  return (
    <section
      className={
        'space-y-2 rounded-xl border p-3 ' +
        (props.active
          ? testing
            ? 'border-blue-500 bg-blue-50'
            : 'border-emerald-600 bg-emerald-50'
          : 'border-neutral-200 bg-white')
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {!props.active && (
          <select
            className="input min-w-0 flex-1 basis-24"
            aria-label={t('ui.auto.language')}
            disabled={props.busy}
            value={locale}
            onChange={(e) => setLocale(e.target.value)}
          >
            {locales.map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
        )}
        {props.active && (
          <strong className={testing ? 'flex-1 text-blue-900' : 'flex-1 text-emerald-900'}>
            {t(testing ? 'ui.auto.testing' : 'ui.auto.running', { n: count })}
          </strong>
        )}
        <button
          className={props.active ? 'btn bg-red-700 text-white' : 'btn-primary bg-emerald-800'}
          disabled={!props.active && (props.busy || props.blocked)}
          onClick={() => (props.active ? stop() : start())}
        >
          {props.active ? <Square size={16} /> : <Mic size={16} />}
          {t(props.active ? 'ui.auto.stop' : 'ui.auto.start')}
        </button>
      </div>
      <p className="text-sm text-neutral-700">
        {t(props.active ? (sample ? 'ui.auto.hint' : 'ui.auto.planHint') : 'ui.auto.detail', {
          name: sample,
        })}
      </p>
      {!props.active && <p className="text-sm">{t('ui.auto.mix')}</p>}
      {!props.active && (
        <button
          type="button"
          disabled={props.busy || props.blocked}
          className="btn-ghost w-full text-sm text-blue-800"
          onClick={() => start(true)}
        >
          <Mic size={16} />
          {t('ui.auto.test')}
        </button>
      )}
      {!props.active && typeof window.speechSynthesis !== 'undefined' && (
        <label className="flex items-center gap-2 min-h-12">
          <input
            type="checkbox"
            checked={audio}
            onChange={(e) => {
              setAudio(e.target.checked);
              localStorage.setItem('spoken', e.target.checked ? '1' : '0');
            }}
          />
          {t('upgrade.feedback')}
        </label>
      )}
      {props.active && question && <strong role="status">{question}</strong>}
      {props.active && testing && diagnostics && (
        <pre className="whitespace-pre-wrap break-words text-xs">{diagnostics}</pre>
      )}
      {props.active && testing && <p className="text-sm font-semibold text-blue-900">{t('ui.auto.dry')}</p>}
      <div aria-live="polite" className="space-y-1 text-sm">
        {assembling && <p>{t('ui.auto.collecting')}</p>}
        {heard && <p>“{heard}”</p>}
        {props.active && props.busy && <p>{t('ui.auto.saving')}</p>}
        {issue && !prompt && (
          <p className="font-medium text-amber-900">
            {t(issue === 'denied' ? 'ui.voice.denied' : 'ui.auto.' + issue, { name: detail })}
            {issue === 'rejected' && <span className="block">{detail}</span>}
            {['check', 'load'].includes(issue) && props.saveError && (
              <span className="block">{props.saveError}</span>
            )}
          </p>
        )}
        {prompt && <p className="font-medium text-amber-900">{t('ui.auto.retryOrder', { order: prompt })}</p>}
        {!prompt && suggestions.length > 0 && issue !== 'product' && (
          <p>
            {t('ui.auto.closest')} · {suggestions.map((r) => r.customers.name).join(' / ')}
            {suggestions.length > 1 &&
              suggestions.map((r) => (
                <span key={r.stop?.id ?? r.entry?.id} className="block">
                  {[r.customers.name, r.stop?.customers.area, r.stop?.customers.address]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              ))}
          </p>
        )}
        {testing && preview && !issue && (
          <div className="border-t border-blue-200 pt-2 text-blue-900">
            <p className="text-xs font-medium">{t('ui.auto.preview')}</p>
            <strong>{preview}</strong>
          </div>
        )}
        {undoable && receipt && (
          <div className="flex flex-wrap items-center justify-between gap-1 border-t pt-2">
            <span className="w-full text-xs text-neutral-600">{t('ui.auto.last')}</span>
            <strong className="text-emerald-900">✓ {receipt.label}</strong>
            <button
              className="btn-ghost text-sm text-red-700"
              disabled={props.busy}
              onClick={() => void undo()}
            >
              <Undo2 size={16} />
              {t('ui.auto.undo')}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
