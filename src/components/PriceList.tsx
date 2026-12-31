import {onRoute} from '../lib/routeProducts';
import { useCallback, useEffect, useState } from 'react'; import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase'; import { useAuth } from '../lib/auth'; import { rupeesToPaise } from '../lib/logic'; import { ErrorBox } from './ui';
interface P { id: string; name: string; brand: string | null; unit: 'ml' | 'packet'; packet_ml: number | null; price_paise: number }
interface H { id: number; product_id: string; price_paise: number; effective_at: string; created_by: string | null; reason: string | null }
const money = (p: number) => `₹${(p / 100).toFixed(2)}`;
const when = (s: string) => new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
export default function PriceList() {
  const { t } = useTranslation(); const {can,businessId} = useAuth(); const canEdit=can('prices');
  const [ps, setPs] = useState<P[]>([]); const [hs, setHs] = useState<H[]>([]); const [who, setWho] = useState<Record<string, string>>({});
  const [open, setOpen] = useState(''); const [price, setPrice] = useState(''); const [reason, setReason] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [p, h, m] = await Promise.all([supabase.from('products').select('id,name,brand,unit,packet_ml,price_paise').eq('business_id',businessId).eq('active', true).order('name'),
      supabase.from('product_price_history').select('id,product_id,price_paise,effective_at,created_by,reason').eq('business_id',businessId).order('effective_at', { ascending: false }).limit(1000),
      supabase.from('business_members').select('user_id,full_name').eq('business_id',businessId)]);
    if (p.error || h.error) setErr((p.error ?? h.error)!.message);
    setPs((p.data ?? []) as P[]); setHs((h.data ?? []) as H[]); setWho(Object.fromEntries((m.data ?? []).map((x: { user_id: string; full_name: string }) => [x.user_id, x.full_name])));
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function save(id: string) {
    setErr(''); setBusy(true);
    try {
      const paise = rupeesToPaise(Number(price)); if (!(paise > 0)) throw new Error(t('ui.price.bad'));
      const { error } = await supabase.rpc('set_product_price', { p_product: id, p_price: paise, p_reason: reason || null }); if (error) throw new Error(error.message);
      setPrice(''); setReason(''); await load();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  return (<section className="space-y-3"><h2 className="text-xl font-semibold">{t('ui.price.title')}</h2>{err && <ErrorBox>{err}</ErrorBox>}
    {ps.filter(onRoute).map(p => { const h = hs.filter(x => x.product_id === p.id); const per = p.unit === 'ml' ? t('ui.prod.perL') : t('ui.prod.perP'); return (<article key={p.id} className="card space-y-2">
      <h3 className="font-semibold">{[p.brand, p.name.replace('Demo: ', ''), p.packet_ml && `${p.packet_ml} ml`].filter(Boolean).join(' · ')}</h3>
      <p className="text-xl font-bold">{money(p.price_paise)} <span className="text-base font-normal">{per}</span></p>
      {h[0] && <p className="text-sm text-neutral-600">{t('ui.price.since')}: {when(h[0].effective_at)}{h[1] && ` · ${t('ui.price.prev')}: ${money(h[1].price_paise)}`}</p>}
      <button className="btn-ghost w-full" onClick={() => { setOpen(open === p.id ? '' : p.id); setPrice(''); setReason(''); setErr(''); }}>{canEdit ? t('ui.price.update') : t('ui.price.history')}</button>
      {open === p.id && <div className="space-y-2">
        {canEdit && <><input className="input" type="number" inputMode="decimal" min={0} step="0.01" placeholder={t('ui.price.new')} aria-label={t('ui.price.new')} value={price} onChange={e => setPrice(e.target.value)} />
          <input className="input" placeholder={t('ui.price.reason')} aria-label={t('ui.price.reason')} value={reason} onChange={e => setReason(e.target.value)} />
          <p className="text-sm">{t('ui.price.now')}</p><button className="btn-primary w-full" disabled={busy} onClick={() => void save(p.id)}>{t('save')}</button></>}
        <ul className="space-y-1 text-sm">{h.map(x => <li key={x.id}>{when(x.effective_at)}: <b>{money(x.price_paise)}</b>{x.created_by && who[x.created_by] ? ` · ${who[x.created_by]}` : ''}{x.reason ? ` · ${x.reason}` : ''}</li>)}</ul></div>}
    </article>); })}</section>);
}
