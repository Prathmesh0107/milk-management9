import { routeProducts, onRoute } from '../lib/routeProducts';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { rupeesToPaise } from '../lib/logic';
import { ErrorBox, Field, Modal } from '../components/ui';
interface Prod {
  id: string;
  name: string;
  category: string | null;
  brand: string | null;
  unit: 'ml' | 'packet';
  packet_ml: number | null;
  price_paise: number;
  active: boolean;
  demo_batch_id: string | null;
}
const blank = { ...routeProducts[0], unit: 'packet', packet_ml: '500', price: '' };
export default function Products() {
  const { t } = useTranslation();
  const { businessId, role } = useAuth();
  const canEdit = role !== 'worker';
  const [rows, setRows] = useState<Prod[]>([]);
  const [f, setF] = useState(blank);
  const [editId, setEditId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [legacy, setLegacy] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('products').select('*').eq('business_id',businessId).order('name');
    if (error) setErr(error.message);
    else setRows((data ?? []) as Prod[]);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function save() {
    setErr('');
    try {
      if (!editId && (!f.price.trim() || Number(f.price) <= 0)) throw new Error(t('ui.price.bad'));
      if (!editId && f.unit === 'packet' && !f.packet_ml) throw new Error(t('ui.prod.ePacket'));
      if (!f.name.trim()) throw new Error(t('ui.prod.eName'));
      const packet = f.unit === 'packet' && f.packet_ml ? Number(f.packet_ml) : null;
      if (packet !== null && (!Number.isInteger(packet) || packet <= 0)) throw new Error(t('ui.prod.ePacket'));
      const row = {
        name: f.name.trim(),
        category: f.category || null,
        brand: f.brand.trim() || null,
        unit: f.unit,
        packet_ml: packet,
      };
      const { error } = editId
        ? await supabase.from('products').update(row).eq('id', editId)
        : await supabase
            .from('products')
            .insert({ ...row, price_paise: rupeesToPaise(Number(f.price)), business_id: businessId });
      if (error) throw new Error(error.code === '23505' ? t('ui.prod.eDup') : error.message);
      setOpen(false);
      setEditId(null);
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  async function toggle(p: Prod) {
    const { error } = await supabase.from('products').update({ active: !p.active }).eq('id', p.id);
    if (error) setErr(error.message);
    void load();
  }
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">{t('ui.nav.products')}</h1>
        {canEdit && (
          <button
            className="btn-primary shrink-0"
            onClick={() => {
              setEditId(null);
              setF(blank);
              setErr('');
              setOpen(true);
            }}
          >
            + {t('add')}
          </button>
        )}
      </div>
      {!canEdit && <p className="card text-sm">{t('ui.prod.managersOnly')}</p>}
      {err && !open && <ErrorBox>{err}</ErrorBox>}
      {canEdit && (
        <div className="grid grid-cols-2 gap-2">
          {routeProducts.map((preset) => {
            const existing = rows.find(
              (p) =>
                onRoute(p) && p.unit === 'packet' && p.name.trim().toLowerCase() === preset.name.toLowerCase(),
            );
            return (
              <button
                className="btn-ghost"
                key={preset.name}
                disabled={!!existing}
                onClick={() => {
                  setEditId(null);
                  setF({ ...blank, ...preset });
                  setErr('');
                  setOpen(true);
                }}
              >
                {existing ? '✓' : '+ '} {preset.name}
              </button>
            );
          })}
        </div>
      )}
      {rows.some((p) => !onRoute(p)) && (
        <button className="text-sm underline" onClick={() => setLegacy(!legacy)}>
          {t('ui.auto.older')} {legacy ? '−' : '+'}
        </button>
      )}
      {rows.length === 0 && <p className="card text-center text-neutral-600">{t('ui.prod.empty')}</p>}
      {rows
        .filter((p) => legacy || onRoute(p))
        .map((p) => (
          <article key={p.id} className={`card space-y-2 ${p.active ? '' : 'opacity-70'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold">
                  {p.name.replace('Demo: ', '')}
                  {p.demo_batch_id && (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800">DEMO</span>
                  )}
                </h2>
                <p className="text-sm text-neutral-600">
                  {p.unit === 'ml'
                    ? t('ui.stk.loose')
                    : `${t('ui.stk.packets')}${p.packet_ml ? ` · ${p.packet_ml} ml` : ''}`}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-sm font-medium ${p.active ? 'bg-green-100 text-green-800' : 'bg-neutral-100 text-neutral-600'}`}
              >
                {p.active ? t('ui.prod.active') : t('ui.prod.inactive')}
              </span>
            </div>
            <p className="text-xl font-bold">
              ₹{(p.price_paise / 100).toFixed(2)}{' '}
              <span className="text-base font-normal text-neutral-600">
                {p.unit === 'ml' ? t('ui.prod.perL') : t('ui.prod.perP')}
              </span>
            </p>
            {canEdit && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  className="btn-ghost"
                  onClick={() => {
                    setEditId(p.id);
                    setErr('');
                    setOpen(true);
                    setF({
                      name: p.name,
                      category: p.category ?? '',
                      brand: p.brand ?? '',
                      unit: p.unit,
                      packet_ml: p.packet_ml ? String(p.packet_ml) : '',
                      price: String(p.price_paise / 100),
                    });
                  }}
                >
                  {t('edit')}
                </button>
                <button className="btn-ghost" onClick={() => void toggle(p)}>
                  {p.active ? t('deactivate') : t('activate')}
                </button>
              </div>
            )}
          </article>
        ))}
      {open && canEdit && (
        <Modal
          title={editId ? t('ui.prod.editT') : t('ui.prod.newT')}
          onClose={() => setOpen(false)}
          footer={
            <div className="space-y-2">
              {err && <ErrorBox>{err}</ErrorBox>}
              <button className="btn-primary w-full" onClick={() => void save()}>
                {t('save')}
              </button>
            </div>
          }
        >
          {editId ? (
            <p className="font-semibold">{f.name}</p>
          ) : (
            <Field label={t('ui.prod.name')}>
              <select
                className="input"
                value={f.name}
                onChange={(e) => {
                  const preset = routeProducts.find((p) => p.name === e.target.value);
                  if (preset) setF({ ...f, ...preset });
                }}
              >
                {routeProducts.map((p) => (
                  <option key={p.name}>{p.name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field label={t('ui.prod.category')}>
            <select
              className="input"
              disabled={/^Hutatma (Cow|Buffalo)$/i.test(f.name)}
              value={f.category}
              onChange={set('category')}
            >
              <option value="">—</option>
              <option>Cow</option>
              <option>Buffalo</option>
            </select>
          </Field>
          <Field label={t('ui.prod.type')}>
            <select className="input" value={f.unit} onChange={set('unit')}>
              <option value="ml">{t('ui.stk.loose')}</option>
              <option value="packet">{t('ui.stk.packets')}</option>
            </select>
          </Field>
          {f.unit === 'packet' && (
            <Field label={t('ui.prod.packetMl')}>
              <input
                className="input"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={f.packet_ml}
                onChange={set('packet_ml')}
              />
            </Field>
          )}
          {editId ? (
            <p className="text-sm">{t('ui.price.inStock')}</p>
          ) : (
            <Field label={f.unit === 'ml' ? t('ui.prod.priceL') : t('ui.prod.priceP')}>
              <input
                className="input"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={f.price}
                onChange={set('price')}
              />
            </Field>
          )}
        </Modal>
      )}
    </div>
  );
}
