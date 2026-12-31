import {RouteSettings} from '../components/RouteSettings';
import {Variants} from '../components/Variants';
import { fetchAll } from '../lib/fetchAll';
import { onRoute } from '../lib/routeProducts';
import { isDemoRecipient } from '../lib/demoLogic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Edit3,
  MapPin,
  Phone,
  UserRound,
  Wallet,
} from 'lucide-react';
import { supabase, todayIST } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { normalizePhone, toStoredQty, rupeesToPaise } from '../lib/logic';
import { formatMobile, formatQtyShort, longDate, uiLang } from '../lib/ui';
import { loadOutstanding } from '../lib/balances';
import { monthBounds, summarizeCustomerMonth, type RegisterDelivery } from '../lib/customerRegister';
import { ErrorBox, Field, Modal, Section, StatusBadge } from '../components/ui';

interface Plan {
  id: string;
  product_id: string;
  daily_qty: number;
  price_paise: number;
  custom_price: boolean;
  start_date: string;
  end_date: string | null;
  active: boolean;
  products: { name: string; unit: 'ml' | 'packet' } | null;
}
interface Cust {
  id: string;
  name: string;
  phone: string;
  whatsapp: string;
  address: string;
  area: string | null;
  landmark: string | null;
  language: string;
  billing_cycle: 'daily' | 'monthly';
  billing_method: 'actual' | 'fixed';
  fixed_fee_paise: number | null;
  assigned_worker: string | null;
  notes: string | null;
  active: boolean;
  demo_batch_id: string | null;
  voice_variants?:{id:string;spelling:string}[];voice_alias?:string|null;
  customer_product_plans: Plan[];
}
interface Prod {
  brand: string | null;
  demo_batch_id: string | null;
  packet_ml: number | null;
  id: string;
  name: string;
  unit: 'ml' | 'packet';
  price_paise: number;
}
interface Worker {
  user_id: string;
  full_name: string;
  role: string;
}
interface DeliveryItemRow {
  id: string;
  product_id: string;
  planned_qty: number;
  actual_qty: number;
  rate_paise: number;
  unit: 'ml' | 'packet';
  name_at_delivery?:string|null; packet_ml_at_delivery?:number|null;
  products: { name: string; packet_ml: number | null } | null;
}
interface DeliveryRow {
  id: string;
  delivery_date: string;
  status: string;
  worker_id: string | null;
  delivered_at: string | null;
  note: string | null;
  delivery_items: DeliveryItemRow[];
}

const blank = {
  name: '',
  phone: '',
  whatsapp: '',
  address: '',
  area: '',
  landmark: '',
  language: 'en',
  billing_cycle: 'monthly',
  billing_method: 'actual',
  fixed_fee: '',
  assigned_worker: '',
  notes: '',
};
const blankPlan = { product_id: '', qty: '', price: '', start: todayIST(), end: '' };
type Filter = 'all' | 'monthly' | 'daily' | 'inactive';
const nice = (n: string) => n.replace('Demo: ', '');
const currentMonth = () => todayIST().slice(0, 7);

export default function Customers() {
  const { t, i18n } = useTranslation();
  const { businessId, role, session, can } = useAuth();
  const lang = uiLang(i18n.language);
  const canEdit = role !== 'worker';

  const [rows, setRows] = useState<Cust[]>([]);
  const [products, setProducts] = useState<Prod[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [bal, setBal] = useState<Record<string, number>>({});
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [history, setHistory] = useState<DeliveryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [f, setF] = useState(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [plan, setPlan] = useState(blankPlan);

  const money = (p: number) =>
    new Intl.NumberFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(p / 100);

  const load = useCallback(async () => {
    const [c, p, w] = await Promise.all([
      fetchAll<Cust>((f, e) =>
        supabase
          .from('customers')
          .select(
            '*,voice_variants(id,spelling), customer_product_plans(id,product_id,daily_qty,price_paise,custom_price,start_date,end_date,active,products!customer_product_plans_product_id_fkey(name,unit))',
          )
          .eq('business_id', businessId)
          .order('name')
          .order('id')
          .range(f, e),
      )
        .then((data) => ({ data, error: null as Error | null }))
        .catch((error: Error) => ({ data: [] as Cust[], error })),
      supabase
        .from('products')
        .select('id,name,brand,demo_batch_id,packet_ml,unit,price_paise')
        .eq('business_id', businessId)
        .eq('active', true)
        .order('name'),
      supabase
        .from('business_members')
        .select('user_id,full_name,role')
        .eq('business_id', businessId)
        .eq('active', true),
    ]);
    if (c.error) setErr(c.error.message);
    setRows(c.data);
    setProducts((p.data ?? []) as Prod[]);
    setWorkers((w.data ?? []) as Worker[]);
    try {
      if(can('finance'))setBal((await loadOutstanding(businessId)).perCustomer);
    } catch (e) {
      console.error(e);
    }
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedCustomer = rows.find((c) => c.id === selectedCustomerId) ?? null;

  useEffect(() => {
    if (!selectedCustomerId) {
      setHistory([]);
      setHistoryError('');
      return;
    }
    let cancelled = false;
    async function loadHistory() {
      setHistoryLoading(true);
      setHistory([]);
      setHistoryError('');
      try {
        const { start, end } = monthBounds(selectedMonth);
        const { data, error } = await supabase
          .from('delivery_records')
          .select(
            'id,delivery_date,status,worker_id,delivered_at,note,delivery_items(id,product_id,planned_qty,actual_qty,rate_paise,unit,name_at_delivery,packet_ml_at_delivery,products(name))',
          )
          .eq('business_id',businessId).eq('customer_id', selectedCustomerId)
          .gte('delivery_date', start)
          .lte('delivery_date', end)
          .order('delivery_date', { ascending: false });
        if (error) throw new Error(error.message);
        if (!cancelled) setHistory((data ?? []) as unknown as DeliveryRow[]);
      } catch (e) {
        if (!cancelled) setHistoryError((e as Error).message);
      } finally {
        if (!cancelled) setHistoryLoading(false);
      }
    }
    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, [selectedCustomerId, selectedMonth]);

  const openNew = () => {
    setEditId(null);
    setF(blank);
    setPlan({ ...blankPlan, start: todayIST() });
    setErr('');
    setOpen(true);
  };
  const openEdit = (c: Cust) => {
    setEditId(c.id);
    setPlan({ ...blankPlan, start: todayIST() });
    setErr('');
    setOpen(true);
    setF({
      name: c.name,
      phone: c.phone,
      whatsapp: c.whatsapp,
      address: c.address,
      area: c.area ?? '',
      landmark: c.landmark ?? '',
      language: c.language,
      billing_cycle: c.billing_cycle,
      billing_method: c.billing_method,
      fixed_fee: c.fixed_fee_paise != null ? String(c.fixed_fee_paise / 100) : '',
      assigned_worker: c.assigned_worker ?? '',
      notes: c.notes ?? '',
    });
  };

  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    setSaving(true);
    setErr('');
    try {
      if (!f.name.trim() || !f.address.trim()) throw new Error(t('ui.cust.eName'));
      const phone = normalizePhone(f.phone),
        wa = normalizePhone(f.whatsapp || f.phone);
      if (!phone) throw new Error(t('ui.cust.eMobile'));
      if (!wa) throw new Error(t('ui.cust.eWa'));
      if (f.billing_method === 'fixed' && f.billing_cycle === 'daily') throw new Error(t('ui.cust.eFixed'));
      const row = {
        name: f.name.trim().replace(/\s+/g, ' '),
        phone: '+' + phone,
        whatsapp: '+' + wa,
        address: f.address.trim(),
        area: f.area || null,
        landmark: f.landmark || null,
        language: f.language,
        billing_cycle: f.billing_cycle,
        billing_method: f.billing_method,
        fixed_fee_paise: f.billing_method === 'fixed' ? rupeesToPaise(Number(f.fixed_fee)) : null,
        assigned_worker: f.assigned_worker || null,
        notes: f.notes || null,
        updated_by: session!.user.id,
        updated_at: new Date().toISOString(),
      };
      if (!editId && (plan.product_id || plan.qty || plan.price || plan.end)) {
        if (!selProd || !onRoute(selProd)) throw new Error(t('ui.cust.eProduct'));
        const qty = toStoredQty(Number(plan.qty), selProd.unit);
        if (qty <= 0 || qty > 99999) throw new Error(t('ui.cust.eQty'));
        if (!plan.start || (plan.end && plan.end < plan.start)) throw new Error(t('ui.cust.eDates'));
        const { error } = await supabase.rpc('register_route_customer', {
          p_business: businessId,
          p_customer: row,
          p_product: selProd.id,
          p_qty: qty,
          p_start: plan.start,
          p_end: plan.end || null,
          p_price: plan.price === '' ? null : rupeesToPaise(Number(plan.price)),
        });
        if (error) throw new Error(error.message);
      } else {
        const { error } = editId
          ? await supabase.from('customers').update(row).eq('id', editId)
          : await supabase
              .from('customers')
              .insert({ ...row, business_id: businessId, created_by: session!.user.id });
        if (error) throw new Error(error.message);
      }
      setOpen(false);
      setEditId(null);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(c: Cust) {
    if (c.active && !window.confirm(t('ui.cust.confirmOff', { name: c.name }))) return;
    const { error } = await supabase.from('customers').update({ active: !c.active }).eq('id', c.id);
    if (error) setErr(error.message);
    await load();
  }

  async function addPlan() {
    setErr('');
    try {
      const p = products.find((x) => x.id === plan.product_id);
      if (!p) throw new Error(t('ui.cust.eProduct'));
      const qty = toStoredQty(Number(plan.qty), p.unit);
      if (qty <= 0) throw new Error(t('ui.cust.eQty'));
      if (plan.end && plan.end < plan.start) throw new Error(t('ui.cust.eDates'));
      const prior=cur?.customer_product_plans.find(a=>a.active && a.product_id===p.id && a.start_date<=plan.start && (!a.end_date || a.end_date>=plan.start));
      const special=plan.price===''?null:rupeesToPaise(Number(plan.price));
      if(prior && !window.confirm(t('upgrade.replace',{old:prior.custom_price?money(prior.price_paise):t('upgrade.regular'),next:special===null?t('upgrade.regular'):money(special),date:plan.start}))) return;
      const {error}=await supabase.rpc('schedule_plan',{p_customer:editId,p_product:p.id,p_qty:qty,p_start:plan.start,p_end:plan.end||null,p_special:special,p_replace:prior?.id??null});
      if (error) throw new Error(error.message);
      setPlan({ ...blankPlan, start: todayIST() });
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function togglePlan(p: Plan) {
    if (p.active) {
      // Close the historical plan; never erase its original effective period.
      const { error } = await supabase
        .from('customer_product_plans')
        .update({ active: false })
        .eq('id', p.id);
      if (error) setErr(error.message);
    } else {
      // A restarted plan is a new effective period, not an edit to old history.
      if (!editId) return;
      const { error } = await supabase.from('customer_product_plans').insert({
        business_id: businessId,
        customer_id: editId,
        product_id: p.product_id,
        daily_qty: p.daily_qty,
        price_paise: p.price_paise,
        custom_price: p.custom_price,
        start_date: todayIST(),
        end_date: null,
      });
      if (error) setErr(error.message);
    }
    await load();
  }

  const chips: [Filter, string][] = [
    ['all', t('ui.cust.fAll')],
    ['monthly', t('ui.cust.fMonthly')],
    ['daily', t('ui.cust.fDaily')],
    ['inactive', t('ui.cust.fInactive')],
  ];
  const shown = rows
    .filter(
      (c) =>
        (filter === 'all' || (filter === 'inactive' ? !c.active : c.active && c.billing_cycle === filter)) &&
        (c.name.toLowerCase().includes(q.trim().toLowerCase()) || c.phone.includes(q.trim())),
    )
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));

  const cur = rows.find((c) => c.id === editId);
  const selProd = products.find((p) => p.id === plan.product_id);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const planLine = (p: Plan) =>
    `${nice(p.products?.name ?? t('ui.cust.unknownProduct'))}: ${formatQtyShort(p.daily_qty, p.products?.unit ?? 'ml', lang)}${t('ui.cust.perDay')}`;

  const profileRecords = useMemo<RegisterDelivery[]>(
    () =>
      history.map((record) => ({
        id: record.id,
        delivery_date: record.delivery_date,
        status: record.status,
        items: (record.delivery_items ?? []).map((item) => ({
          product_id: item.product_id,
          product_name: nice(item.name_at_delivery ?? item.products?.name ?? t('ui.cust.unknownProduct')),
          unit: item.unit,
          planned_qty: item.planned_qty,
          actual_qty: item.actual_qty,
          rate_paise: item.rate_paise,
        })),
      })),
    [history, t],
  );
  const summary = useMemo(() => summarizeCustomerMonth(profileRecords), [profileRecords]);
  const monthLabel = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    return new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, 1)));
  }, [selectedMonth, lang]);
  const changeMonth = (delta: number) => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const next = new Date(Date.UTC(year, month - 1 + delta, 1));
    setSelectedMonth(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`);
  };
  const profilePlans = selectedCustomer?.customer_product_plans ?? [];

  if (selectedCustomer) {
    const due = bal[selectedCustomer.id] ?? 0;
    return (
      <div className="space-y-4">
        <button type="button" className="btn-ghost min-h-[44px] px-3" onClick={() => setSelectedCustomerId(null)}>
          <ArrowLeft size={18} aria-hidden /> {t('ui.cust.backRegister')}
        </button>
        {canEdit && (
          <Link
            className="btn-primary min-h-[52px] w-full"
            to={`/reports/${selectedCustomer.id}?y=${selectedMonth.slice(0, 4)}&m=${Number(selectedMonth.slice(5, 7))}`}
          >
            <Wallet size={20} aria-hidden />
            {t('ui.acct.openAccount')}
          </Link>
        )}

        <RouteSettings c={selectedCustomer} key={selectedCustomer.id+'route'} b={businessId!} load={load} due={due} finance={can('finance')}/>
        {role==='owner'&&<Variants key={selectedCustomer.id} customer={selectedCustomer} customers={rows} business={businessId!} refresh={load}/>}
        <section className="card space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {t('ui.cust.profileTitle')}
              </p>
              <h1 className="mt-1 break-words text-2xl font-bold">{selectedCustomer.name}</h1>
              <p className="mt-1 text-sm text-neutral-600">
                {selectedCustomer.billing_cycle === 'monthly' ? t('ui.cust.monthlyC') : t('ui.cust.dailyC')} ·{' '}
                {selectedCustomer.active ? t('ui.cust.active') : t('ui.cust.fInactive')}
              </p>
              {selectedCustomer.demo_batch_id && (
                <span className="mt-2 inline-flex rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">
                  DEMO
                </span>
              )}
            </div>
            {due > 0 && (
              <div className="shrink-0 rounded-xl bg-red-50 px-3 py-2 text-right text-red-700">
                <p className="text-xs">{t('ui.cust.currentBalance')}</p>
                <p className="text-lg font-bold">{money(due)}</p>
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <a
              className="flex min-h-[44px] items-center gap-2 rounded-lg bg-neutral-50 px-3 py-2 font-medium text-brand-dark"
              href={`tel:${selectedCustomer.phone}`}
            >
              <Phone size={17} />
              {formatMobile(selectedCustomer.phone)}
            </a>
            <a
              className="flex min-h-[44px] items-center gap-2 rounded-lg bg-neutral-50 px-3 py-2 font-medium text-brand-dark"
              href={
                isDemoRecipient(selectedCustomer.demo_batch_id, selectedCustomer.whatsapp)
                  ? undefined
                  : `https://wa.me/${normalizePhone(selectedCustomer.whatsapp)}`
              }
              target="_blank"
              rel="noreferrer"
            >
              <UserRound size={17} />
              {formatMobile(selectedCustomer.whatsapp)}
            </a>
          </div>
          <div className="space-y-1 rounded-lg bg-neutral-50 p-3 text-sm">
            <p className="flex items-start gap-2">
              <MapPin size={16} className="mt-0.5 shrink-0 text-neutral-500" />
              <span>
                {selectedCustomer.address}
                {selectedCustomer.area ? ` · ${selectedCustomer.area}` : ''}
                {selectedCustomer.landmark ? ` · ${selectedCustomer.landmark}` : ''}
              </span>
            </p>
            <p>
              {t('ui.cust.fLang')}:{' '}
              {({ en: 'English', hi: 'हिन्दी', mr: 'मराठी' } as Record<string, string>)[
                selectedCustomer.language
              ] ?? selectedCustomer.language}
            </p>
            <p>
              {t('ui.cust.fWorker')}:{' '}
              {workers.find((w) => w.user_id === selectedCustomer.assigned_worker)?.full_name ?? t('ui.cust.none')}
            </p>
            <p>
              {t('ui.cust.fBilling')}:{' '}
              {selectedCustomer.billing_method === 'fixed'
                ? `${t('ui.cust.bFixed')} ${selectedCustomer.fixed_fee_paise != null ? money(selectedCustomer.fixed_fee_paise) : ''}`
                : t('ui.cust.bActual')}
            </p>
            {selectedCustomer.notes && (
              <p>
                {t('ui.cust.fNotes')}: {selectedCustomer.notes}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <h2 className="text-sm font-semibold">{t('ui.cust.milkPlans')}</h2>
            {profilePlans.length === 0 ? (
              <p className="text-sm text-neutral-600">{t('ui.cust.noPlans')}</p>
            ) : (
              profilePlans.map((p) => (
                <div
                  key={p.id}
                  className="flex items-start justify-between gap-3 border-b border-neutral-100 py-2 last:border-0"
                >
                  <div className="min-w-0">
                    <p className="font-medium">{planLine(p)}</p>
                    <p className="text-xs text-neutral-500">
                      {t('ui.cust.from')} {p.start_date}
                      {p.end_date ? ` · ${t('ui.cust.to')} ${p.end_date}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">
                      {p.custom_price
                        ? `${money(p.price_paise)}${p.products?.unit === 'ml' ? '/L' : '/pkt'} · ${t('ui.price.special')}`
                        : t('ui.price.default')}
                    </p>
                    <p className="text-xs text-neutral-500">
                      {p.active ? t('ui.cust.active') : t('ui.cust.inactivePlan')}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
          {canEdit && (
            <div className="grid grid-cols-2 gap-2 border-t border-neutral-200 pt-3">
              <button className="btn-ghost" onClick={() => openEdit(selectedCustomer)}>
                <Edit3 size={17} />
                {t('edit')}
              </button>
              <button className="btn-ghost" onClick={() => void toggleActive(selectedCustomer)}>
                {selectedCustomer.active ? t('deactivate') : t('activate')}
              </button>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl font-bold">{t('ui.cust.monthlyRegister')}</h2>
              <p className="text-sm text-neutral-600">{t('ui.cust.actualHistoryOnly')}</p>
            </div>
            <CalendarDays size={22} className="text-brand-dark" aria-hidden />
          </div>
          <div className="card flex items-center justify-between gap-2 py-2">
            <button
              type="button"
              className="btn-ghost min-h-[44px] px-3"
              aria-label={t('ui.cust.previousMonth')}
              onClick={() => changeMonth(-1)}
            >
              <ChevronLeft size={20} />
            </button>
            <label className="min-w-0 flex-1 text-center">
              <span className="sr-only">{t('ui.cust.selectMonth')}</span>
              <input
                className="input mx-auto max-w-[210px] text-center font-semibold"
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="btn-ghost min-h-[44px] px-3"
              aria-label={t('ui.cust.nextMonth')}
              onClick={() => changeMonth(1)}
            >
              <ChevronRight size={20} />
            </button>
          </div>
          <p className="text-center text-sm font-semibold text-neutral-700">{monthLabel}</p>
          {historyError && <ErrorBox>{historyError}</ErrorBox>}
          {historyLoading ? (
            <div className="card text-center text-neutral-600">{t('ui.cust.historyLoading')}</div>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-2">
                <div className="card p-3">
                  <p className="text-xs text-neutral-600">{t('ui.cust.deliveredDays')}</p>
                  <p className="text-2xl font-bold text-green-700">{summary.deliveredDays}</p>
                </div>
                <div className="card p-3">
                  <p className="text-xs text-neutral-600">{t('ui.cust.absentDays')}</p>
                  <p className="text-2xl font-bold text-amber-700">{summary.absentDays}</p>
                </div>
                <div className="card p-3">
                  <p className="text-xs text-neutral-600">{t('ui.cust.skippedDays')}</p>
                  <p className="text-2xl font-bold text-blue-700">{summary.skippedDays}</p>
                </div>
              </div>
              {summary.products.length > 0 && (
                <section className="card space-y-2">
                  <h3 className="font-semibold">{t('ui.cust.productConsumption')}</h3>
                  {summary.products.map((product) => (
                    <div
                      key={product.product_id}
                      className="flex items-center justify-between gap-3 border-b border-neutral-100 py-2 last:border-0"
                    >
                      <span className="min-w-0 text-sm">{product.product_name}</span>
                      <strong className="shrink-0 text-base">
                        {formatQtyShort(product.actual_qty, product.unit, lang)}
                      </strong>
                    </div>
                  ))}
                </section>
              )}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{t('ui.cust.dateWiseRegister')}</h3>
                  <span className="text-xs text-neutral-500">
                    {summary.recordedDays} {t('ui.cust.recordedDays').toLowerCase()}
                  </span>
                </div>
                {history.length === 0 ? (
                  <div className="card text-center text-sm text-neutral-600">{t('ui.cust.noHistory')}</div>
                ) : (
                  history.map((record) => (
                    <article key={record.id} className="card space-y-2 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-semibold">{longDate(record.delivery_date, lang)}</h4>
                        <StatusBadge status={record.status} />
                      </div>
                      {(record.delivery_items ?? []).length > 0 && (
                        <div className="space-y-1 border-t border-neutral-100 pt-2">
                          {record.delivery_items.map((item) => (
                            <div key={item.id} className="flex items-center justify-between gap-2 text-sm">
                              <span className="min-w-0">
                                {nice(item.name_at_delivery ?? item.products?.name ?? t('ui.cust.unknownProduct'))}
                              </span>
                              <span className="shrink-0 text-right">
                                {record.status === 'DELIVERED'
                                  ? formatQtyShort(item.actual_qty, item.unit, lang)
                                  : `${t('ui.cust.planned')}: ${formatQtyShort(item.planned_qty, item.unit, lang)}`}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      {record.delivered_at && (
                        <p className="text-xs text-neutral-500">
                          {t('ui.cust.deliveryTime')}:{' '}
                          {new Intl.DateTimeFormat(lang === 'en' ? 'en-IN' : `${lang}-IN`, {
                            hour: 'numeric',
                            minute: '2-digit',
                            timeZone: 'Asia/Kolkata',
                          }).format(new Date(record.delivered_at))}
                        </p>
                      )}
                      {record.worker_id && (
                        <p className="text-xs text-neutral-500">
                          {t('ui.cust.deliveryWorker')}:{' '}
                          {workers.find((w) => w.user_id === record.worker_id)?.full_name ?? t('ui.cust.none')}
                        </p>
                      )}
                      {record.note && (
                        <p className="rounded-lg bg-neutral-50 p-2 text-sm text-neutral-700">
                          {t('ui.cust.deliveryNote')}: {record.note}
                        </p>
                      )}
                    </article>
                  ))
                )}
              </section>
            </>
          )}
        </section>
        {open && canEdit && CustomerFormModal()}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">{t('ui.cust.registerTitle')}</h1>
          <p className="text-sm text-neutral-600">{t('ui.cust.customerCount', { count: shown.length })}</p>
        </div>
        {canEdit && (
          <button className="btn-primary shrink-0" onClick={openNew}>
            + {t('add')}
          </button>
        )}
      </div>
      <input
        className="input"
        inputMode="search"
        placeholder={t('ui.cust.search')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="flex flex-wrap gap-2" role="group">
        {chips.map(([k, label]) => (
          <button
            key={k}
            className={`${filter === k ? 'btn-primary' : 'btn-ghost'} min-h-[44px] px-3`}
            aria-pressed={filter === k}
            onClick={() => setFilter(k)}
          >
            {label}
          </button>
        ))}
      </div>
      {err && !open && <ErrorBox>{err}</ErrorBox>}
      {shown.length === 0 && <p className="card text-center text-neutral-600">{t('ui.cust.empty')}</p>}
      {shown.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <div className="hidden grid-cols-[42px_minmax(0,1fr)_150px_110px] gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-neutral-500 sm:grid">
            <span>#</span>
            <span>{t('ui.cust.customerColumn')}</span>
            <span>{t('ui.cust.dailyMilkColumn')}</span>
            <span className="text-right">{t('ui.cust.balanceColumn')}</span>
          </div>
          {shown.map((c, index) => {
            const activePlans = c.customer_product_plans.filter((p) => p.active&&p.start_date<=todayIST()&&(!p.end_date||p.end_date>=todayIST()));
            const due = bal[c.id] ?? 0;
            const qtyText = activePlans
              .map(
                (p) =>
                  `${formatQtyShort(p.daily_qty, p.products?.unit ?? 'ml', lang)} ${nice(p.products?.name ?? '')}`,
              )
              .join(' · ');
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCustomerId(c.id)}
                className={`grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 border-b border-neutral-100 px-3 py-3 text-left last:border-0 hover:bg-green-50/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand sm:grid-cols-[42px_minmax(0,1fr)_150px_110px] sm:px-4 ${c.active ? '' : 'bg-neutral-50 opacity-70'}`}
              >
                <span className="text-sm tabular-nums text-neutral-400">{index + 1}</span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="truncate text-base text-neutral-900">{c.name}</strong>
                    {c.demo_batch_id && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">
                        DEMO
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-neutral-600">
                    {c.billing_cycle === 'monthly' ? t('ui.cust.monthlyC') : t('ui.cust.dailyC')}
                    {c.area ? ` · ${c.area}` : ''} · {formatMobile(c.phone)}
                  </span>
                  <span className="mt-1 block truncate text-sm text-neutral-700 sm:hidden">
                    {qtyText || t('ui.cust.noPlans')}
                  </span>
                </span>
                <span className="hidden min-w-0 text-sm text-neutral-700 sm:block">
                  {qtyText || t('ui.cust.noPlans')}
                </span>
                <span className="flex items-center justify-end gap-1 text-right">
                  {due > 0 ? (
                    <strong className="rounded-full bg-red-50 px-2.5 py-1 text-sm text-red-700">
                      {money(due)}
                    </strong>
                  ) : (
                    <span className="text-sm text-neutral-400">—</span>
                  )}
                  <ChevronRight size={17} className="text-neutral-400 sm:hidden" aria-hidden />
                </span>
              </button>
            );
          })}
        </div>
      )}
      {open && canEdit && CustomerFormModal()}
    </div>
  );

  function CustomerFormModal() {
    return (
      <Modal
        title={editId ? t('ui.cust.editT') : t('ui.cust.newT')}
        onClose={() => setOpen(false)}
        footer={
          <div className="space-y-2">
            {err && <ErrorBox>{err}</ErrorBox>}
            <button className="btn-primary w-full" disabled={saving} onClick={() => void save()}>
              {t('save')}
            </button>
          </div>
        }
      >
        <Section title={t('ui.cust.secPersonal')}>
          <Field label={t('form.name')}>
            <input className="input" value={f.name} onChange={set('name')} autoComplete="off" />
          </Field>
          <Field label={t('ui.cust.fMobile')}>
            <input
              className="input"
              type="tel"
              inputMode="tel"
              placeholder="+91"
              value={f.phone}
              onChange={set('phone')}
            />
          </Field>
          <Field label={t('ui.cust.fWa')}>
            <input className="input" type="tel" inputMode="tel" value={f.whatsapp} onChange={set('whatsapp')} />
          </Field>
        </Section>
        <Section title={t('ui.cust.secAddress')}>
          <Field label={t('ui.cust.fArea')}>
            <input className="input" value={f.area} onChange={set('area')} />
          </Field>
          <Field label={t('ui.cust.fAddress')}>
            <textarea className="input" rows={2} value={f.address} onChange={set('address')} />
          </Field>
          <Field label={t('ui.cust.fLandmark')}>
            <input className="input" value={f.landmark} onChange={set('landmark')} />
          </Field>
        </Section>
        <Section title={t('ui.cust.secPrefs')}>
          <Field label={t('ui.cust.fType')}>
            <select className="input" value={f.billing_cycle} onChange={set('billing_cycle')}>
              <option value="monthly">{t('form.monthly')}</option>
              <option value="daily">{t('form.daily')}</option>
            </select>
          </Field>
          <Field label={t('ui.cust.fLang')}>
            <select className="input" value={f.language} onChange={set('language')}>
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="mr">मराठी</option>
            </select>
          </Field>
          <Field label={t('ui.cust.fBilling')}>
            <select className="input" value={f.billing_method} onChange={set('billing_method')}>
              <option value="actual">{t('ui.cust.bActual')}</option>
              <option value="fixed">{t('ui.cust.bFixed')}</option>
            </select>
          </Field>
          {f.billing_method === 'fixed' && (
            <Field label={t('ui.cust.fFee')}>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                min={0}
                value={f.fixed_fee}
                onChange={set('fixed_fee')}
              />
            </Field>
          )}
          <Field label={t('ui.cust.fWorker')}>
            <select className="input" value={f.assigned_worker} onChange={set('assigned_worker')}>
              <option value="">{t('ui.cust.noWorker')}</option>
              {workers.map((w) => (
                <option key={w.user_id} value={w.user_id}>
                  {w.full_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('ui.cust.fNotes')}>
            <textarea className="input" rows={2} value={f.notes} onChange={set('notes')} />
          </Field>
        </Section>
        <Section title={t('ui.cust.secPlans')}>
          {!editId && <p className="text-neutral-600">{t('ui.auto.newPlan')}</p>}
          <p className="text-sm text-neutral-600">{t('ui.auto.planHint')}</p>
          {cur && cur.customer_product_plans.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">{t('ui.cust.planList')}</p>
              {cur.customer_product_plans.map((p) => (
                <div
                  key={p.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border border-neutral-200 p-2 ${p.active ? '' : 'opacity-50'}`}
                >
                  <span className="min-w-0 text-sm">
                    {planLine(p)} · {p.start_date} – {p.end_date??'…'} ·{' '}
                    {p.custom_price
                      ? `₹${(p.price_paise / 100).toFixed(2)} (${t('ui.price.special')})`
                      : t('ui.price.default')}
                  </span>
                  <button className="btn-ghost shrink-0 px-2" onClick={() => void togglePlan(p)}>
                    {p.active ? t('deactivate') : t('activate')}
                  </button>
                </div>
              ))}
            </div>
          )}
          <Field label={t('ui.cust.pProduct')}>
            <select
              className="input"
              value={plan.product_id}
              onChange={(e) => setPlan({ ...plan, product_id: e.target.value })}
            >
              <option value="">—</option>
              {products
                .filter((p) => (cur?.demo_batch_id ? p.demo_batch_id === cur.demo_batch_id : onRoute(p)))
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {nice(p.name)} {p.packet_ml ? p.packet_ml + ' ml' : ''}
                  </option>
                ))}
            </select>
          </Field>
          <Field label={selProd?.unit === 'packet' ? t('ui.cust.pQtyP') : t('ui.cust.pQtyL')}>
            <input
              className="input"
              type="number"
              inputMode={selProd?.unit === 'packet' ? 'numeric' : 'decimal'}
              min={0}
              step={selProd?.unit === 'packet' ? 1 : 0.1}
              value={plan.qty}
              onChange={(e) => setPlan({ ...plan, qty: e.target.value })}
            />
          </Field>
          <Field label={t('ui.price.specialField')}>
            <input
              className="input"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              placeholder={t('ui.price.default')}
              value={plan.price}
              onChange={(e) => setPlan({ ...plan, price: e.target.value })}
            />
          </Field>
          <Field label={t('ui.cust.pStart')}>
            <input
              className="input"
              type="date"
              value={plan.start}
              onChange={(e) => setPlan({ ...plan, start: e.target.value })}
            />
          </Field>
          <Field label={t('ui.cust.pEnd')}>
            <input
              className="input"
              type="date"
              value={plan.end}
              onChange={(e) => setPlan({ ...plan, end: e.target.value })}
            />
          </Field>
          {editId && (
            <button className="btn-ghost w-full" onClick={() => void addPlan()}>
              + {t('ui.cust.pAdd')}
            </button>
          )}
        </Section>
      </Modal>
    );
  }
}
