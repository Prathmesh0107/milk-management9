import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { addDays } from '../lib/dashboard';
import { supabase, todayIST } from '../lib/supabase';
import { isDemoRecipient } from '../lib/demoLogic';
import { normalizePhone, waLink } from '../lib/logic';
import { money } from './DeliveryTotals';
import { Field, ErrorBox } from './ui';

type Customer = {
  id: string;
  name: string;
  whatsapp: string;
  language: string;
  demo_batch_id: string | null;
  paused_from?: string | null;
  resume_on?: string | null;
  route_order?: number | null;
  vacation_note?: string | null;
};
export function RouteSettings({
  c,
  b,
  due,
  load,
  finance,
}: {
  c: Customer;
  b: string;
  due: number;
  load: () => Promise<void>;
  finance: boolean;
}) {
  const { t } = useTranslation();
  const [start, setStart] = useState(c.paused_from ?? ''),
    [end, setEnd] = useState(c.resume_on ? addDays(c.resume_on, -1) : '');
  const [order, setOrder] = useState(String(c.route_order ?? '')),
    [note, setNote] = useState(c.vacation_note ?? '');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [ok, setOk] = useState('');
  const [events, setEvents] = useState<{ opened_at: string; balance_paise: number }[]>([]);
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setOk('');
    try {
      await task();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (end && (!start || start > end)) throw Error(t('ui.cust.eDates'));
    const { error } = await supabase
      .from('customers')
      .update({
        paused_from: start || null,
        resume_on: end ? addDays(end, 1) : null,
        vacation_note: note || null,
        route_order: order ? Number(order) : null,
      })
      .eq('id', c.id)
      .eq('business_id', b)
      .select('id')
      .single();
    if (error) throw Error(error.message);
    await load();
    setOk(t('upgrade.saved'));
  }
  async function one() {
    const { data, error } = await supabase.rpc('generate_route', {
      p_business: b,
      p_date: todayIST(),
      p_customer: c.id,
      p_once: true,
    });
    if (error) throw Error(error.message);
    setOk(data.created ? t('upgrade.ready') : t('upgrade.checkStop'));
  }
  async function history() {
    const { data, error } = await supabase
      .from('reminder_events')
      .select('opened_at,balance_paise')
      .eq('business_id', b)
      .eq('customer_id', c.id)
      .order('opened_at', { ascending: false })
      .limit(30);
    if (error) throw Error(error.message);
    setEvents(data ?? []);
  }
  const phone = normalizePhone(c.whatsapp);
  async function remind() {
    if (!phone || !due || isDemoRecipient(c.demo_batch_id, c.whatsapp)) return;
    const text = t('upgrade.reminder', { lng: c.language, name: c.name, due: money(due) });
    if (!window.confirm(text)) return;
    const tab = window.open(waLink(phone, text), '_blank');
    if (!tab) throw Error(t('upgrade.blocked'));
    tab.opener = null;
    const { error } = await supabase
      .from('reminder_events')
      .insert({ customer_id: c.id, business_id: b, balance_paise: due });
    if (error) throw Error(error.message);
    await history();
  }
  return (
    <details className="card space-y-2">
      <summary>{t('upgrade.schedule')}</summary>
      <Field label={t('upgrade.order')}>
        <input
          className="input"
          type="number"
          min={0}
          value={order}
          onChange={(e) => setOrder(e.target.value)}
        />
      </Field>
      <Field label={t('upgrade.from')}>
        <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
      </Field>
      <Field label={t('upgrade.until')}>
        <input type="date" className="input" value={end} onChange={(e) => setEnd(e.target.value)} />
      </Field>
      <Field label={t('ui.stk.notes')}>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <button disabled={busy} className="btn-primary w-full" onClick={() => void run(save)}>
        {t('save')}
      </button>
      <button disabled={busy} className="btn-ghost w-full" onClick={() => void run(one)}>
        {t('upgrade.one')}
      </button>
      {finance && (
        <>
          <button
            disabled={!due || busy || !phone || isDemoRecipient(c.demo_batch_id, c.whatsapp)}
            className="btn-ghost w-full"
            onClick={() => void run(remind)}
          >
            {t('upgrade.remind')} · {money(due)}
          </button>
          <button disabled={busy} className="btn-ghost w-full" onClick={() => void run(history)}>
            {t('upgrade.opened')}
          </button>
          {events.map((x) => (
            <p key={x.opened_at}>
              {new Date(x.opened_at).toLocaleString()} · {money(x.balance_paise)}
            </p>
          ))}
        </>
      )}
      {error && <ErrorBox>{error}</ErrorBox>}
      {ok && <p role="status">{ok}</p>}
    </details>
  );
}
