import { useSync } from '../components/Sync';
import { cachePatch, cacheRoute, cachedRoute, minimal } from '../lib/offline';
import RouteWindow from '../components/RouteWindow';
import type { DirectoryEntry } from '../lib/autoDelivery';
import { dayPlans, type DayPlan } from '../lib/dayPlans';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRightLeft, Mic, Pencil, Undo2 } from 'lucide-react';
import { supabase, todayIST } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { normalizePhone } from '../lib/logic';
import { addDays } from '../lib/dashboard';
import { fetchAll } from '../lib/fetchAll';
import { formatMobile, formatQtyShort, longDate, uiLang } from '../lib/ui';
import { openWhatsApp, markSent, type WaLog } from '../lib/whatsapp';
import { isDemoRecipient } from '../lib/demoLogic';
import { type Product, type Plan } from '../lib/delivery';
import { eligible, logOf, nice, type Row } from '../lib/deliveryRows';
import WaPreview from '../components/WaPreview';
import HandsFree from '../components/HandsFree';
import VoiceEntry from '../components/VoiceEntry';
import DeliveryReview, { type Review, type Request } from '../components/DeliveryReview';
import DeliveryTotals from '../components/DeliveryTotals';
import { ErrorBox, InfoBox, StatusBadge } from '../components/ui';

export default function Deliveries() {
  const { businessId } = useAuth();
  const [date, setDate] = useState(todayIST);
  return businessId ? (
    <DeliveryDay key={businessId + date} businessId={businessId} date={date} setDate={setDate} />
  ) : null;
}

function DeliveryDay({
  businessId,
  date,
  setDate,
}: {
  businessId: string;
  date: string;
  setDate: (date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { session, role } = useAuth();
  const lang = uiLang(i18n.language);
  const [directory, setDirectory] = useState<DirectoryEntry[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const currentRows = useRef(rows);
  currentRows.current = rows;
  const [products, setProducts] = useState<Product[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(q.trim().toLowerCase()), 65);
    return () => clearTimeout(timer);
  }, [q]);
  const [worker, setWorker] = useState('');
  const [workerNames, setWorkerNames] = useState<Record<string, string>>({});
  const [sort, setSort] = useState('route');
  const [area, setArea] = useState('');
  const [status, setStatus] = useState('');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [loadError, setLoadError] = useState('');
  const [stockNote, setStockNote] = useState('');
  const [notice, setNotice] = useState('');
  const [handsFree, setHandsFree] = useState(false);
  const [voice, setVoice] = useState(false);
  const [form, setForm] = useState<Review | null>(null);
  const saving = useRef(false);
  const sequence = useRef(0);
  const refreshing = useRef(false);
  const scope = session!.user.id + '/' + businessId;
  const canEdit = (r: Row) =>
    !sync.queued.has(r.id) && (role !== 'worker' || !r.worker_id || r.worker_id === session?.user.id);
  const load = useCallback(async () => {
    const token = ++sequence.current;
    refreshing.current = true;
    try {
      if (!navigator.onLine) {
        const snap = await cachedRoute(scope, date);
        if (!snap) throw Error(t('upgrade.offline'));
        if (token !== sequence.current) return;
        setRows(snap.rows);
        setProducts(snap.products);
        setPlans(snap.plans);
        setReady(true);
        setLoadError('');
        return;
      }
      const [records, catalogue, prices, names] = await Promise.all([
        fetchAll<Row>((f, e) =>
          supabase
            .from('delivery_records')
            .select(
              'id,customer_id,worker_id,demo_batch_id,status,version,delivered_at,customers(name,phone,whatsapp,address,area,language,instructions,active,paused_from,resume_on,assigned_worker,route_order),delivery_items(id,product_id,planned_qty,actual_qty,rate_paise,unit,priced_at,name_at_delivery,packet_ml_at_delivery,products(name)),whatsapp_logs(id,status,message)',
            )
            .eq('business_id', businessId)
            .eq('delivery_date', date)
            .order('created_at')
            .order('id')
            .range(f, e),
        ),
        fetchAll<Product>((f, e) =>
          supabase
            .from('products')
            .select('id,name,brand,category,packet_ml,unit,price_paise,active,demo_batch_id')
            .eq('business_id', businessId)
            .order('name')
            .order('id')
            .range(f, e),
        ),
        fetchAll<DayPlan>((f, e) =>
          supabase
            .from('customer_product_plans')
            .select('customer_id,product_id,daily_qty,price_paise,custom_price,start_date,end_date')
            .eq('business_id', businessId)
            .eq('active', true)
            .lte('start_date', date)
            .or('end_date.is.null,end_date.gte.' + date)
            .order('start_date', { ascending: false })
            .order('created_at', { ascending: false })
            .order('id')
            .range(f, e),
        ),
        fetchAll<DirectoryEntry>((f, e) =>
          supabase
            .from('customers')
            .select(
              'id,name,active,paused_from,resume_on,assigned_worker,demo_batch_id,voice_alias,voice_variants(id,spelling)',
            )
            .eq('business_id', businessId)
            .order('id')
            .range(f, e),
        ),
      ]);
      if (sequence.current !== token) return;
      setDirectory(names);
      const day = dayPlans(records, catalogue, prices);
      if (date === todayIST() && globalThis.indexedDB)
        void cacheRoute(scope, minimal(day.rows, day.products, prices, date)).catch(() =>
          setNotice(t('upgrade.failed')),
        );
      setRows(day.rows);
      setProducts(day.products);
      setPlans(prices);
      setReady(true);
      setLoadError('');
      return { ...day, directory: names, plans: prices };
    } catch (e) {
      if (sequence.current === token) setLoadError((e as Error).message);
    } finally {
      if (sequence.current === token) refreshing.current = false;
    }
  }, [date, businessId, scope, t]);
  const sync = useSync(scope, load);
  useEffect(() => {
    if (!sync.online) setHandsFree(false);
  }, [sync.online]);
  useEffect(() => {
    const online = () => void load();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [load]);
  useEffect(() => {
    void load();
    const refresh = () => {
      if (!saving.current && !refreshing.current && !document.hidden) void load();
    };
    window.addEventListener('focus', refresh);
    let tick = 0;
    let last = new Date(Date.now() - 60000).toISOString();
    const id = window.setInterval(async () => {
      if (!navigator.onLine || saving.current || refreshing.current || document.hidden) return;
      if (++tick % 6 === 0) {
        refresh();
        return;
      }
      const token = sequence.current;
      const next = new Date(Date.now() - 30000).toISOString();
      const { data, error } = await supabase
        .from('delivery_records')
        .select('id,version')
        .eq('business_id', businessId)
        .eq('delivery_date', date)
        .gte('updated_at', last)
        .limit(101);
      if (token !== sequence.current || saving.current || error || !data) return;
      last = next;
      if (data.length > 100) {
        refresh();
        return;
      }
      const versions = new Map(currentRows.current.map((r) => [r.id, r.version]));
      const delta = data.filter((x) => versions.get(x.id) !== x.version);
      if (delta.length > 10 || delta.some((x) => !versions.has(x.id))) {
        refresh();
        return;
      }
      if (!delta.length) return;
      const changes = await Promise.all(delta.map((x) => supabase.rpc('route_row', { d: x.id })));
      if (token !== sequence.current || saving.current) return;
      if (changes.some((x) => x.error || !x.data || x.data.status === 'PENDING')) {
        refresh();
        return;
      }
      const updates = changes.map((x) => x.data as Row);
      if (globalThis.indexedDB && date === todayIST()) void cachePatch(scope, updates, date).catch(() => {});
      setRows((list) => list.map((r) => updates.find((x) => x.id === r.id && x.version > r.version) ?? r));
    }, 20000);
    return () => {
      sequence.current++;
      window.removeEventListener('focus', refresh);
      window.clearInterval(id);
    };
  }, [load]);

  function clear() {
    setErr('');
    setStockNote('');
    setNotice('');
  }
  function review(next: Review) {
    clear();
    setVoice(false);
    setForm(next);
  }
  async function send({ rpc, params }: Request) {
    if (saving.current) return false;
    let ok: boolean | string | { already: true } | { saved: number } = false;
    let checkDelivered = false;
    let patched = false;
    saving.current = true;
    setBusy(true);
    clear();
    try {
      const stop = rows.find((r) => r.id === params.p_delivery);
      if (!navigator.onLine) {
        if (rpc !== 'save_delivery' || handsFree || !stop || stop.status !== 'PENDING' || date !== todayIST())
          throw Error(t('upgrade.offline'));
        await sync.queue(stop.customers.name, date, params);
        setForm(null);
        patched = true;
        return false;
      }
      const { error, data } = await supabase.rpc(rpc, params);
      if (!error && data?.row) {
        // Supersede any earlier background read. Only merge server-confirmed rows.
        sequence.current++;
        refreshing.current = false;
        const patch = dayPlans(
          [data.row, ...(data.target ? [data.target] : [])],
          products,
          plans as DayPlan[],
        ).rows;
        setRows((list) => list.map((r) => patch.find((x) => x.id === r.id && x.version >= r.version) ?? r));

        if (globalThis.indexedDB && date === todayIST())
          void cachePatch(scope, patch, date).catch(() => setNotice(t('upgrade.failed')));
        const amounts = Object.entries(data.remaining ?? {}).flatMap(([id, n]) => {
          const p = products.find((x) => x.id === id);
          return p && typeof n === 'number' ? [p.name + ' ' + formatQtyShort(n, p.unit, lang)] : [];
        });
        if (amounts.length) setStockNote(amounts.join(' · '));
        patched = true;
      }
      if (!error && data?.outcome === 'already') {
        setNotice(t('upgrade.already'));
        setForm(null);
        return { already: true } as const;
      }
      if (
        error &&
        !error.code &&
        rpc === 'save_delivery' &&
        !handsFree &&
        stop?.status === 'PENDING' &&
        date === todayIST() &&
        globalThis.indexedDB
      ) {
        await sync.queue(stop.customers.name, date, params);
        setForm(null);
        patched = true;
        return false;
      }
      if (error) {
        const code = error.message.split(':')[0];
        const key: Record<string, string> = {
          PRICE_CHANGED: 'del.price',
          STALE: 'del.stale',
          BILLED: 'del.billed',
          SIZE_CHANGED: 'fix.size',
          LINKED_PAYMENT: 'fix.linked',
          'Invalid destination': 'fix.noTarget',
        };
        checkDelivered =
          code === 'STALE' && handsFree && rpc === 'save_delivery' && params.p_status === 'DELIVERED';
        const detail = /^(Insufficient stock|Stock missing)/.test(code)
          ? t('upgrade.shortage')
          : key[code]
            ? t('ui.' + key[code])
            : error.message;
        setErr(detail);
        // A known database rejection is different from an unknown network outcome.
        if (key[code] || error.code === 'P0001') ok = detail;
      } else {
        ok = params.p_source === 'voice' && Number.isInteger(data?.version) ? { saved: data.version } : true;
        setForm(null);
        setNotice(
          t(
            form?.mode === 'move' ? 'ui.fix.moved' : form?.mode === 'undo' ? 'ui.fix.undone' : 'ui.fix.saved',
          ),
        );
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      const refreshed = patched ? undefined : await load();
      if (
        checkDelivered &&
        refreshed?.rows.some((r) => r.id === params.p_delivery && r.status === 'DELIVERED' && canEdit(r))
      ) {
        setErr('');
        ok = { already: true };
      }
      saving.current = false;
      setBusy(false);
    }
    return ok;
  }
  function skip(r: Row) {
    if (window.confirm(t('ui.del.confirmSkip', { name: r.customers.name })))
      void send({
        rpc: 'save_delivery',
        params: {
          p_delivery: r.id,
          p_version: r.version,
          p_status: 'CUSTOMER_SKIP',
          p_items: [],
          p_message: null,
        },
      });
  }

  async function generate() {
    setBusy(true);
    clear();
    try {
      const { data, error } = await supabase.rpc('generate_route', { p_business: businessId, p_date: date });
      if (error) throw Error(error.message);
      setNotice(t('upgrade.generated', { created: data.created, items_written: data.items_written }));
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function wa(r: Row, l: WaLog, kind: 'open' | 'sent') {
    clear();
    try {
      if (kind === 'open') await openWhatsApp(l, r.customers.whatsapp);
      else await markSent(l, session!.user.id);
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  const areas = useMemo(
    () => [...new Set(rows.map((r) => r.customers.area).filter((a): a is string => !!a))].sort(),
    [rows],
  );
  const workerIds = useMemo(
    () => Array.from(new Set(rows.map((r) => r.worker_id).filter((x): x is string => !!x))),
    [rows],
  );
  useEffect(() => {
    if (!workerIds.length || role === 'worker' || !sync.online) return;
    let valid = true;
    void Promise.resolve(
      supabase.from('business_members').select('user_id,full_name').eq('business_id', businessId),
    ).then(({ data }) => {
      if (valid && data) setWorkerNames(Object.fromEntries(data.map((x) => [x.user_id, x.full_name])));
    });
    return () => {
      valid = false;
    };
  }, [businessId, role, workerIds.length, sync.online]);
  const shown = useMemo(
    () =>
      rows
        .filter(
          (r) =>
            (!status || r.status === status) &&
            (!worker || (r.worker_id ?? 'shared') === worker) &&
            (!area || r.customers.area === area) &&
            [r.customers.name, r.customers.address, r.customers.area]
              .join(' ')
              .toLowerCase()
              .includes(search),
        )
        .sort(
          (a, b) =>
            Number(b.status === 'PENDING') - Number(a.status === 'PENDING') ||
            (sort === 'area'
              ? (a.customers.area ?? '').localeCompare(b.customers.area ?? '')
              : sort === 'building'
                ? a.customers.address.localeCompare(b.customers.address)
                : 0) ||
            (a.customers.route_order ?? 1e9) - (b.customers.route_order ?? 1e9),
        ),
    [rows, status, area, search, sort, worker],
  );
  const due = rows.filter((r) => r.status !== 'PAUSED');
  const done = due.filter((r) => r.status !== 'PENDING').length;
  const pct = due.length ? Math.round((done / due.length) * 100) : 0;
  const items = useMemo(
    () =>
      rows.flatMap((r) =>
        r.delivery_items.map((i) => ({
          ...i,
          delivery_date: date,
          customer_id: r.customer_id,
          status: r.status,
        })),
      ),
    [date, rows],
  );
  const locked = handsFree || busy || !ready || !!loadError;
  const today = date === todayIST();
  const haveNames = rows.length > 0 || directory.length > 0;
  async function prepareStop(customer: DirectoryEntry) {
    if (
      !customer.active ||
      (customer.paused_from &&
        customer.paused_from <= date &&
        (!customer.resume_on || date < customer.resume_on)) ||
      !role ||
      (role === 'worker' && customer.assigned_worker && customer.assigned_worker !== session?.user.id) ||
      !today ||
      date !== todayIST() ||
      document.hidden
    )
      return false;
    // Same unique key as Generate list. A concurrent delivery must never
    // be reset to pending or reassigned by a voice command.
    const { error } = await supabase.rpc('generate_route', {
      p_business: businessId,
      p_date: date,
      p_customer: customer.id,
    });
    if (error) {
      setErr(error.message);
      return false;
    }
    return true;
  }
  useEffect(() => {
    if (!today || !haveNames) setHandsFree(false);
  }, [today, haveNames]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('ui.nav.deliveries')}</h1>
        <button
          className="btn-primary bg-emerald-700"
          disabled={locked || !sync.online || !rows.length}
          onClick={() => {
            clear();
            setVoice(true);
          }}
        >
          <Mic size={19} aria-hidden />
          {t('ui.voice.title')}
        </button>
      </div>
      {sync.panel}
      {stockNote && (
        <p className="text-sm font-medium">
          {t('upgrade.stockLeft')} · {stockNote}
        </p>
      )}
      {ready && sync.online && today && haveNames && (
        <HandsFree
          directory={directory}
          rows={rows}
          date={date}
          plans={plans}
          products={products}
          canEdit={canEdit}
          refresh={load}
          prepareStop={prepareStop}
          saveError={err || loadError}
          active={handsFree}
          setActive={setHandsFree}
          busy={busy}
          blocked={!!loadError || voice || !!form}
          send={send}
          clear={clear}
        />
      )}
      <div className="flex items-center gap-2">
        <button
          className="btn-ghost w-12 shrink-0 px-0 text-xl"
          disabled={busy || handsFree}
          aria-label={t('ui.del.prev')}
          onClick={() => setDate(addDays(date, -1))}
        >
          ‹
        </button>
        <input
          type="date"
          className="input min-w-0 flex-1 text-center"
          disabled={busy || handsFree}
          aria-label={longDate(date, lang)}
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
        />
        <button
          className="btn-ghost w-12 shrink-0 px-0 text-xl"
          disabled={busy || handsFree}
          aria-label={t('ui.del.next')}
          onClick={() => setDate(addDays(date, 1))}
        >
          ›
        </button>
      </div>
      {loadError && (
        <>
          <ErrorBox>{loadError}</ErrorBox>
          <button className="btn-ghost w-full" onClick={() => void load()}>
            {t('ui.daily.retry')}
          </button>
        </>
      )}
      {!ready && !loadError && <p role="status">{t('ui.loading')}</p>}
      {ready && (
        <>
          <DeliveryTotals items={items} products={products} today={today} showMoney={role !== 'worker'} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-32 flex-1">
              <p className="mb-1 text-sm font-medium">{t('ui.del.progress', { done, total: due.length })}</p>
              <div
                className="h-2 overflow-hidden rounded-full bg-neutral-200"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div className="h-2 bg-brand" style={{ width: pct + '%' }} />
              </div>
            </div>
            <button
              className={rows.length ? 'btn-ghost text-sm' : 'btn-primary w-full'}
              disabled={locked || !sync.online}
              onClick={() => void generate()}
            >
              {t('ui.daily.generate')}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <input
              className="input col-span-2 sm:col-span-1"
              placeholder={t('ui.del.search')}
              aria-label={t('ui.del.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              className="input"
              aria-label={t('ui.del.allStatus')}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{t('ui.del.allStatus')}</option>
              {['PENDING', 'DELIVERED', 'ABSENT', 'CUSTOMER_SKIP', 'PAUSED', 'NOT_VISITED'].map((s) => (
                <option key={s} value={s}>
                  {t('status.' + s)}
                </option>
              ))}
            </select>
            {areas.length > 0 && (
              <select
                className="input"
                aria-label={t('ui.del.allAreas')}
                value={area}
                onChange={(e) => setArea(e.target.value)}
              >
                <option value="">{t('ui.del.allAreas')}</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            )}
          </div>
          {err && !form && <ErrorBox>{err}</ErrorBox>}
          {notice && !handsFree && <InfoBox>{notice}</InfoBox>}
          {role !== 'worker' && workerIds.length > 0 && (
            <select
              className="input"
              aria-label={t('upgrade.workers')}
              value={worker}
              onChange={(e) => setWorker(e.target.value)}
            >
              <option value="">{t('upgrade.workers')}</option>
              <option value="shared">{t('ui.stk.noWorker')}</option>
              {workerIds.map((id) => (
                <option key={id} value={id}>
                  {workerNames[id] ?? id.slice(0, 8)}
                </option>
              ))}
            </select>
          )}
          <select
            className="input"
            aria-label={t('upgrade.order')}
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            {['route', 'area', 'building'].map((x) => (
              <option key={x} value={x}>
                {t('upgrade.' + x)}
              </option>
            ))}
          </select>
          {!shown.length && (
            <p className="card text-center text-neutral-600">
              {t(rows.length ? 'ui.daily.noMatch' : 'ui.daily.empty')}
            </p>
          )}
          <RouteWindow rows={shown}>
            {(r) => {
              const l = logOf(r),
                validWa = !!normalizePhone(r.customers.whatsapp ?? '');
              const delivered = r.status === 'DELIVERED';
              return (
                <article key={r.id} className="card space-y-2" data-testid="delivery">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-semibold">{r.customers.name}</h2>
                      <p className="text-sm text-neutral-600">
                        {[r.customers.area, r.customers.address].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  {r.customers.phone && (
                    <a
                      className="inline-flex min-h-[44px] items-center font-medium text-brand-dark underline"
                      href={'tel:' + r.customers.phone}
                    >
                      {t('ui.del.phone')} · {formatMobile(r.customers.phone)}
                    </a>
                  )}
                  {r.customers.instructions && (
                    <p className="rounded-lg bg-amber-50 p-2 text-sm">{r.customers.instructions}</p>
                  )}
                  <ul className="space-y-1">
                    {r.delivery_items
                      .filter((i) => (delivered ? i.actual_qty : i.planned_qty) > 0)
                      .map((i) => (
                        <li key={i.id}>
                          {nice(i.products.name)} ·{' '}
                          <b>{formatQtyShort(delivered ? i.actual_qty : i.planned_qty, i.unit, lang)}</b>
                        </li>
                      ))}
                  </ul>
                  {r.status === 'PENDING' && !eligible(r, date) && (
                    <ErrorBox>{t('upgrade.unavailable')}</ErrorBox>
                  )}
                  {sync.queued.has(r.id) && <InfoBox>{t('upgrade.local')}</InfoBox>}
                  {!sync.queued.has(r.id) && canEdit(r) && r.status === 'PENDING' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        className="btn-primary min-h-[56px] text-lg"
                        disabled={locked || (r.status === 'PENDING' && !eligible(r, date))}
                        onClick={() => review({ mode: 'edit', source: r })}
                      >
                        {t('ui.del.deliver')}
                      </button>
                      <button
                        className="btn-ghost min-h-[56px] text-blue-900"
                        disabled={locked}
                        onClick={() => skip(r)}
                      >
                        {t('skip')}
                      </button>
                    </div>
                  )}
                  {sync.online && canEdit(r) && (delivered || r.status === 'CUSTOMER_SKIP') && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        className="btn-ghost"
                        disabled={locked || (r.status === 'PENDING' && !eligible(r, date))}
                        onClick={() => review({ mode: 'edit', source: r })}
                      >
                        <Pencil size={16} />
                        {t('ui.del.edit')}
                      </button>
                      <button
                        className="btn-ghost text-red-700"
                        disabled={locked}
                        onClick={() => review({ mode: 'undo', source: r })}
                      >
                        <Undo2 size={16} />
                        {t('ui.fix.undo')}
                      </button>
                      {delivered && (
                        <button
                          className="btn-ghost col-span-2 text-emerald-800"
                          disabled={locked}
                          onClick={() => review({ mode: 'move', source: r })}
                        >
                          <ArrowRightLeft size={17} />
                          {t('ui.fix.move')}
                        </button>
                      )}
                    </div>
                  )}
                  {sync.online && delivered && l && (
                    <div className="space-y-2 border-t border-neutral-200 pt-3">
                      <p className="text-sm text-neutral-600">{t('ui.del.waReady')}</p>
                      <WaPreview
                        message={l.message}
                        demo={isDemoRecipient(r.demo_batch_id, r.customers.whatsapp)}
                      />
                      {l.status === 'SENT' ? (
                        <p className="font-medium text-brand-dark">{t('ui.del.sentOk')}</p>
                      ) : (
                        <div className="grid gap-2">
                          <button
                            className="btn-primary w-full"
                            disabled={
                              busy || !validWa || isDemoRecipient(r.demo_batch_id, r.customers.whatsapp)
                            }
                            onClick={() => void wa(r, l, 'open')}
                          >
                            {t('sendWa')}
                          </button>
                          {l.status === 'OPENED' && (
                            <button className="btn-ghost w-full" onClick={() => void wa(r, l, 'sent')}>
                              {t('markSent')}
                            </button>
                          )}
                          {!validWa && <p className="text-sm text-red-700">{t('noWa')}</p>}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            }}
          </RouteWindow>
        </>
      )}
      {voice && (
        <VoiceEntry
          directory={directory}
          rows={rows}
          products={products}
          date={date}
          canEdit={canEdit}
          close={() => setVoice(false)}
          review={(source, spoken) => review({ mode: 'edit', source, spoken })}
        />
      )}
      {form && (
        <DeliveryReview
          form={form}
          date={date}
          products={products}
          plans={plans}
          busy={busy}
          error={loadError || err}
          stale={
            !!loadError ||
            !rows.some((r) => r.id === form.source.id && r.version === form.source.version && canEdit(r))
          }
          close={() => {
            setForm(null);
            clear();
          }}
          send={(request) => void send(request)}
          targets={rows.filter(
            (r) => eligible(r, date) && canEdit(r) && r.demo_batch_id === form.source.demo_batch_id,
          )}
        />
      )}
    </div>
  );
}
