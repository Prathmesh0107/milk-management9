import { spokenChoice } from '../lib/spokenNames';
import { registeredOrder, routeMatch, type DirectoryEntry } from '../lib/autoDelivery';
import { utterance } from '../lib/utterance';
import { genericMilk, singlePlanned, hasProduct } from '../lib/voice';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mic, Square } from 'lucide-react';
import { useDailyQuantity, productMatches, voiceLine } from '../lib/voice';
import { eligible, productLabel, stopKey, stopLabel, type Row } from '../lib/deliveryRows';
import type { Line, Product } from '../lib/delivery';
import { formatQtyShort, uiLang, longDate } from '../lib/ui';
import { ErrorBox, Field } from './ui';
import DeliverySheet from './DeliverySheet';

import { speechEngine, locales, type Recognition } from '../lib/speech';
export default function VoiceEntry({
  rows,
  directory,
  products,
  date,
  canEdit,
  close,
  review,
}: {
  rows: Row[];
  directory: DirectoryEntry[];
  products: Product[];
  date: string;
  canEdit: (r: Row) => boolean;
  close: () => void;
  review: (r: Row, line: Line) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = uiLang(i18n.language);
  const [locale, setLocale] = useState(lang + '-IN');
  const [text, setText] = useState('');
  const [customer, setCustomer] = useState('');
  const [product, setProduct] = useState('');
  const [issue, setIssue] = useState('');
  const [listening, setListening] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const buffer = useRef<ReturnType<typeof utterance> | null>(null);
  const Speech = speechEngine();
  const retry = useRef<number | undefined>(undefined);
  function clearMic() {
    buffer.current?.cancel();
    buffer.current = null;
    window.clearTimeout(retry.current);
    const active = recognition.current;
    recognition.current = null;
    window.clearTimeout(timer.current);
    try {
      active?.abort();
    } catch {
      /* already stopped */
    }
  }
  useEffect(() => () => clearMic(), []);
  function change(s: string) {
    setText(s);
    setCustomer('');
    setProduct('');
    setIssue('');
  }
  function listen() {
    if (!Speech || buffer.current) return;
    change('');
    setListening(true);
    const phrases = utterance({
      choose: (choices) => spokenChoice(choices, { rows, products, directory }),
      conflict() {
        end('retry');
      },
      complete(words) {
        const cmd = registeredOrder(words, { products, rows, directory });
        return !!cmd && hasProduct(cmd);
      },
      preview: change,
      finish(words, unclear) {
        change(words);
        end(unclear ? 'retry' : '');
      },
    });
    buffer.current = phrases;
    function end(reason: string) {
      if (buffer.current !== phrases) return;
      clearMic();
      setListening(false);
      setIssue(reason);
    }
    function begin() {
      if (!Speech || buffer.current !== phrases) return;
      try {
        const rec = new Speech();
        recognition.current = rec;
        rec.lang = locale;
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 4;
        phrases.restart();
        rec.onresult = (e) => {
          if (recognition.current === rec) phrases.result(e);
        };
        rec.onerror = (e) => {
          if (recognition.current === rec && e.error !== 'no-speech')
            end(['not-allowed', 'service-not-allowed'].includes(e.error) ? 'denied' : 'retry');
        };
        rec.onend = () => {
          if (recognition.current !== rec) return;
          recognition.current = null;
          if (phrases.hasText()) retry.current = window.setTimeout(begin, 300);
          else end('retry');
        };
        rec.start();
      } catch {
        end('retry');
      }
    }
    timer.current = window.setTimeout(() => end('retry'), 20000);
    begin();
  }
  const parsed = registeredOrder(text, { products, rows, directory });
  const ranked = parsed ? routeMatch(rows, directory, parsed.name) : undefined;
  const pending = rows.filter((r) => eligible(r, date) && canEdit(r));
  const best = ranked?.winner;
  const person = best?.customers ?? ranked?.entry;
  const reason =
    person?.active === false
      ? 'disabledCustomer'
      : person?.paused_from && person.paused_from <= date
        ? 'pausedCustomer'
        : ranked?.offRoute
          ? 'unscheduled'
          : null;
  const blocked = !!ranked?.offRoute || (!!best && !pending.includes(best));
  const suggested = ranked?.rows.filter((r) => pending.includes(r)) ?? [];
  const choices = suggested.length ? suggested : pending;
  const selected = customer ? choices.find((r) => stopKey(r) === customer) : blocked ? undefined : best;
  const command = parsed && selected ? useDailyQuantity(parsed, selected.delivery_items) : parsed;
  const planIssue =
    selected && command && (command.usual || genericMilk(command))
      ? (selected.planProblem ??
        (command.usual && !singlePlanned(selected.delivery_items)
          ? selected.delivery_items.length > 1
            ? 'manyPlans'
            : 'brand'
          : undefined))
      : undefined;
  const catalogue =
    command && selected && !planIssue
      ? products.filter(
          (p) =>
            p.active &&
            (!p.routeHidden || selected.delivery_items.some((i) => i.product_id === p.id)) &&
            (!command.usual || p.id === singlePlanned(selected.delivery_items)) &&
            p.demo_batch_id === selected.demo_batch_id,
        )
      : [];
  const matching = catalogue.filter((p) =>
    genericMilk(command!) ? p.id === singlePlanned(selected!.delivery_items) : productMatches(p, command!.product),
  );
  const options = (matching.length || command?.usual ? matching : catalogue).filter((p) => voiceLine(command!, p));
  const picked = product
    ? options.find((p) => p.id === product)
    : matching.length && options.length === 1
      ? options[0]
      : undefined;
  const line = picked && command ? voiceLine(command, picked) : null;
  const example = pending[0];
  const exampleItem = example?.delivery_items.find((i) => i.planned_qty > 0);
  const exampleProduct = products.find((p) => p.id === exampleItem?.product_id);
  const sampleName = example?.customers.name ?? (locale === 'en-IN' ? 'Amit Patil' : 'अमित पाटील');
  const buffalo = exampleProduct && productMatches(exampleProduct, 'buffalo');
  const packet = exampleItem?.unit !== 'ml';
  const sample =
    locale === 'mr-IN'
      ? [sampleName, 'दोन', packet ? 'पॅकेट' : 'लिटर', buffalo ? 'म्हशीचे दूध' : 'गाईचे दूध'].join(' ')
      : locale === 'hi-IN'
        ? [sampleName, 'दो', packet ? 'पैकेट' : 'लीटर', buffalo ? 'भैंस का दूध' : 'गाय का दूध'].join(' ')
        : [sampleName, '2', packet ? 'packets' : 'litres', buffalo ? 'buffalo milk' : 'cow milk'].join(' ');
  return (
    <DeliverySheet
      title={t('ui.voice.title')}
      close={close}
      footer={
        <button
          className="btn-primary w-full"
          disabled={listening || !selected || !line || blocked}
          onClick={() => {
            if (selected && line) review(selected, line);
          }}
        >
          {t('ui.voice.review')}
        </button>
      }
    >
      <p className="text-sm font-medium text-emerald-800">{longDate(date, lang)}</p>
      <p className="text-sm text-neutral-600">
        {t('ui.voice.example')}
        <br />
        <strong className="text-neutral-900">“{sample}”</strong>
      </p>
      {Speech ? (
        <>
          <div className="flex flex-wrap gap-2">
            <select
              className="input min-w-0 flex-1 basis-28"
              aria-label={t('ui.language')}
              value={locale}
              disabled={listening}
              onChange={(e) => setLocale(e.target.value)}
            >
              {locales.map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <button
              className={listening ? 'btn bg-red-700 text-white' : 'btn-primary'}
              onClick={() => {
                if (listening) {
                  clearMic();
                  setListening(false);
                } else listen();
              }}
            >
              {listening ? <Square size={18} /> : <Mic size={18} />}
              {t(listening ? 'ui.voice.stop' : 'ui.voice.speak')}
            </button>
          </div>
          <p role="status" className="text-sm text-neutral-600">
            {t(listening ? 'ui.voice.listening' : 'ui.voice.privacy')} {t('ui.auto.mix')}
          </p>
        </>
      ) : (
        <p role="status" className="text-sm text-amber-800">
          {t('ui.voice.unsupported')}
        </p>
      )}
      {issue && <ErrorBox>{t('ui.voice.' + issue)}</ErrorBox>}
      <Field label={t('ui.voice.transcript')}>
        <input
          className="input"
          maxLength={240}
          placeholder={sample}
          value={text}
          disabled={listening}
          onChange={(e) => change(e.target.value)}
        />
      </Field>
      {text && !command && <p className="text-sm text-amber-800">{t('ui.voice.format')}</p>}
      {command && (blocked || !choices.length) && (
        <ErrorBox>
          {best?.status === 'DELIVERED'
            ? t('ui.auto.already', { name: best.customers.name })
            : t(reason ? 'ui.auto.' + reason : 'ui.voice.blocked', { name: person?.name })}
        </ErrorBox>
      )}
      {command && !blocked && choices.length > 0 && (
        <>
          <Field label={t('dash.customer')}>
            <select
              className="input"
              value={selected ? stopKey(selected) : ''}
              onChange={(e) => {
                setCustomer(e.target.value);
                setProduct('');
              }}
            >
              <option value="" disabled>
                {t('ui.voice.chooseCustomer')}
              </option>
              {choices.map((r) => (
                <option key={r.id} value={stopKey(r)}>
                  {stopLabel(r)}
                </option>
              ))}
            </select>
          </Field>
          {!selected && (
            <p className="text-sm text-amber-800">{t('ui.voice.checkName', { name: command.name })}</p>
          )}
          {selected && options.length === 0 && (
            <ErrorBox>{t(planIssue ? 'ui.auto.' + planIssue : 'ui.voice.noSize')}</ErrorBox>
          )}
          {selected && options.length > 0 && (
            <Field label={t('ui.voice.product')}>
              <select className="input" value={picked?.id ?? ''} onChange={(e) => setProduct(e.target.value)}>
                <option value="" disabled>
                  {t('ui.voice.chooseProduct')}
                </option>
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {productLabel(p)} ·{' '}
                    {formatQtyShort(
                      p.unit === 'ml' ? command.qty : Number(voiceLine(command, p)!.qty),
                      p.unit,
                      lang,
                    )}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {picked && line && (
            <p className="rounded-xl bg-emerald-50 p-3 font-medium text-emerald-900">
              {productLabel(picked)} ·{' '}
              {formatQtyShort(picked.unit === 'ml' ? command.qty : Number(line.qty), picked.unit, lang)}
              {picked.unit === 'packet' && picked.packet_ml
                ? ' = ' + (Number(line.qty) * picked.packet_ml) / 1000 + ' L'
                : ''}
            </p>
          )}
        </>
      )}
    </DeliverySheet>
  );
}
