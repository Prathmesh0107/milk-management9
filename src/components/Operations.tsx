import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase, todayIST } from '../lib/supabase';
import { addDays } from '../lib/dashboard';
import { money } from './DeliveryTotals';
import { csv, download } from '../lib/export';
import { useAuth } from '../lib/auth';
import { ErrorBox } from './ui';

type Sale = { worker: string; name: string; unit: string; qty: number; amount: number; ml: number | null };
type Forecast = {
  worker: string;
  name: string;
  customers: number;
  packets: number;
  ml: number | null;
  unknown: number;
};
type Stock = {
  name: string;
  unit: string;
  opening: number | null;
  loaded: number;
  delivered: number;
  waste: number;
  remaining: number;
};
type Report = {
  workers: Record<string, string>;
  forecast: Forecast[];
  sales: Sale[];
  expected: number;
  stock: Stock[];
  collected: number;
  corrections: number;
  stops: { worker: string; completed: number; pending: number; skipped: number }[];
};
type Log = { entity: string; action: string; actor: string; source: string; reason: string; at_time: string };
export default function Operations({ monthly, month }: { monthly: object[]; month: string }) {
  const { t } = useTranslation(),
    { businessId, role } = useAuth();
  const [day, setDay] = useState(todayIST),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [closing, setClosing] = useState<Report>(),
    [tomorrow, setTomorrow] = useState<Report>(),
    [due, setDue] = useState(0);
  const [history, setHistory] = useState<Log[]>([]),
    [table, setTable] = useState('customers');
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function read() {
    const args = { p_business: businessId };
    const [a, b, c, h] = await Promise.all([
      supabase.rpc('route_summary', { ...args, p_day: day }),
      supabase.rpc('route_summary', { ...args, p_day: addDays(day, 1) }),
      supabase.rpc('outstanding_balances', args),
      supabase
        .from('activity_log')
        .select('entity,action,actor,source,reason,at_time')
        .eq('business_id', businessId)
        .order('at_time', { ascending: false })
        .limit(30),
    ]);
    for (const r of [a, b, c, h]) if (r.error) throw Error(r.error.message);
    setClosing(a.data);
    setTomorrow(b.data);
    setDue(c.data.total);
    setHistory(h.data ?? []);
  }
  async function backup() {
    if (role !== 'owner') return;
    if (table === 'monthly') {
      download('monthly-' + month, [csv(monthly)]);
      return;
    }
    const parts: BlobPart[] = [];
    let cursor: string | number | null = null;
    for (;;) {
      let q = supabase.from(table).select('*').eq('business_id', businessId).order('id').limit(500);
      if (cursor !== null) q = q.gt('id', cursor);
      const { data, error } = await q;
      if (error) throw Error(error.message);
      if (!data?.length) break;
      const text = csv(data);
      parts.push(new Blob([cursor === null ? text : text.slice(text.indexOf('\r\n'))]));
      cursor = data[data.length - 1].id;
    }
    if (!parts.length) throw Error(t('upgrade.empty'));
    download(table + '-' + todayIST(), parts);
  }
  const worker = (id: string) => closing?.workers[id] ?? t('ui.stk.noWorker');
  const volume = (a: { ml: number | null; unknown?: number }[]) =>
    a.some((x) => x.ml == null || x.unknown) ? '—' : a.reduce((s, x) => s + (x.ml ?? 0), 0) / 1000 + ' L';
  const sum = (a: Sale[]) => money(a.reduce((s, x) => s + x.amount, 0));
  return (
    <details className="card space-y-3">
      <summary className="font-bold">{t('upgrade.closeDay')}</summary>
      <input
        type="date"
        className="input"
        disabled={busy}
        value={day}
        onChange={(e) => {
          setDay(e.target.value);
          setClosing(undefined);
        }}
      />
      <button className="btn-primary w-full" disabled={!day || busy} onClick={() => void run(read)}>
        {busy ? t('ui.loading') : t('upgrade.show')}
      </button>
      {error && <ErrorBox>{error}</ErrorBox>}
      {closing && tomorrow && (
        <>
          <section className="space-y-2 rounded-xl bg-green-50 p-3">
            <h2 className="font-bold">
              {t('upgrade.expected')} · {addDays(day, 1)}
            </h2>
            <p>
              {tomorrow.expected} {t('ui.nav.customers')} ·{' '}
              {tomorrow.forecast.reduce((a, b) => a + b.packets, 0)} {t('upgrade.packets')} ·{' '}
              {volume(tomorrow.forecast)}
            </p>
            {tomorrow.forecast.map((x, i) => (
              <div className="border-t pt-2" key={i}>
                <b>{x.name}</b> · {worker(x.worker)}
                <p>
                  {x.customers} {t('ui.nav.customers')} · {x.packets} {t('upgrade.packets')} · {volume([x])}
                </p>
              </div>
            ))}
          </section>
          <section className="space-y-2">
            <h2 className="font-bold">
              {day} · {t('upgrade.expected')} {closing.expected}
            </h2>
            <p>
              {closing.sales.reduce((s, x) => s + (x.unit === 'packet' ? x.qty : 0), 0)}{' '}
              {t('upgrade.packets')} · {volume(closing.sales)}
            </p>
            <p>
              {t('upgrade.sales')} <b>{sum(closing.sales)}</b>
            </p>
            <p>
              {t('ui.home.collection')} <b>{money(closing.collected)}</b>
            </p>
            <p>
              {t('upgrade.currentDue')} {money(due)}
            </p>
            <p>
              {t('upgrade.corrections')} {closing.corrections}
            </p>
            {closing.stops.map((x, i) => (
              <div key={i} className="border-t py-2">
                <b>
                  {worker(x.worker)} · {sum(closing.sales.filter((a) => a.worker === x.worker))}
                </b>
                <p>
                  {t('status.DELIVERED')} {x.completed} · {t('status.PENDING')} {x.pending} · {t('skip')}{' '}
                  {x.skipped}
                </p>
              </div>
            ))}
            {closing.stock.map((x, i) => (
              <div key={i} className="border-t py-2">
                <b>
                  {x.name} · {x.unit === 'ml' ? 'ml' : t('upgrade.packets')}
                </b>
                <p>
                  {t('ui.stk.opening')} {x.opening ?? '—'} · {t('ui.stk.loaded')} {x.loaded ?? '—'} ·{' '}
                  {t('stock.wastage')} {x.waste ?? '—'}
                </p>
                <p>
                  {t('stock.delivered')} {x.delivered} · {t('stock.remaining')} {x.remaining ?? '—'}
                </p>
              </div>
            ))}
            {closing.sales.map((x, i) => (
              <p key={i}>
                {x.name} · {worker(x.worker)} · {volume([x])} · {sum([x])}
              </p>
            ))}
            <details>
              <summary>{t('upgrade.activity')}</summary>
              {history.map((x, i) => (
                <p className="border-b py-2" key={i}>
                  {new Date(x.at_time).toLocaleString()} · {worker(x.actor)} · {x.source} · {x.entity} ·{' '}
                  {x.action} · {x.reason}
                </p>
              ))}
            </details>
          </section>
        </>
      )}
      {role === 'owner' && (
        <div className="space-y-2">
          <select aria-label="CSV" className="input" value={table} onChange={(e) => setTable(e.target.value)}>
            {[
              'customers',
              'products',
              'customer_product_plans',
              'delivery_records',
              'delivery_items',
              'stock_entries',
              'payments',
              'payment_reversals',
              'monthly_bills',
              'monthly_bill_items',
              'activity_log',
              'monthly',
            ].map((k) => (
              <option key={k} value={k}>
                {k === 'monthly' ? month : k}
              </option>
            ))}
          </select>
          <button className="btn-ghost w-full" disabled={busy} onClick={() => void run(backup)}>
            CSV · {table}
          </button>
        </div>
      )}
      <button className="btn-ghost w-full" onClick={() => window.print()}>
        {t('upgrade.print')}
      </button>
    </details>
  );
}
