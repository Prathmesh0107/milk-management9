import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import {
  type Line,
  type Product,
  type Plan,
  prefill,
  previewAmount,
  rateFor,
  toPayload,
} from '../lib/delivery';
import { type Row, logOf, nice, productLabel, stopKey, stopLabel } from '../lib/deliveryRows';
import { buildMessageItems, lineAmount } from '../lib/logic';
import { formatQtyShort, longDate, uiLang } from '../lib/ui';
import { ErrorBox, Field } from './ui';
import { money } from './DeliveryTotals';
import DeliverySheet from './DeliverySheet';

export type Review = { mode: 'edit' | 'move' | 'undo'; source: Row; spoken?: Line };
export type Request = { rpc: 'save_delivery' | 'correct_delivery'; params: Record<string, unknown> };
type Props = {
  form: Review;
  targets: Row[];
  products: Product[];
  plans: Plan[];
  date: string;
  busy: boolean;
  error: string;
  stale: boolean;
  close: () => void;
  send: (request: Request) => void;
};
export default function DeliveryReview({
  form,
  targets,
  products,
  plans,
  date,
  busy,
  error,
  stale,
  close,
  send,
}: Props) {
  const { t, i18n } = useTranslation();
  const lang = uiLang(i18n.language);
  const { mode, source, spoken } = form;
  const [targetKey, setTargetKey] = useState('');
  const [reason, setReason] = useState('');
  const reasonField = reason.trim() ? { p_reason: reason.trim() } : {};
  const [search, setSearch] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [lines, setLines] = useState<Line[]>(() =>
    spoken ? [spoken] : prefill(source.status, source.delivery_items),
  );
  const target = targets.find((r) => stopKey(r) === targetKey);
  const recipient = target ?? source;
  const rate = (id: string) =>
    rateFor(id, recipient.customer_id, date, recipient.status, recipient.delivery_items, plans, products);
  const items = source.delivery_items.filter((i) => i.actual_qty > 0);
  const available = products.filter(
    (p) =>
      p.demo_batch_id === source.demo_batch_id &&
      ((p.active && !p.routeHidden) || source.delivery_items.some((i) => i.product_id === p.id)),
  );
  const byId = new Map(available.map((p) => [p.id, p]));
  const free = available.filter((p) => !lines.some((x) => x.product_id === p.id));
  const missing = mode === 'edit' && lines.some((l) => !byId.has(l.product_id));
  const editTotal = lines.reduce(
    (sum, x) => sum + previewAmount(x, rate(x.product_id), byId.get(x.product_id)?.unit ?? 'packet'),
    0,
  );
  const moveTotal = items.reduce((sum, i) => sum + lineAmount(i.actual_qty, rate(i.product_id), i.unit), 0);
  const oldTotal = items.reduce((sum, i) => sum + lineAmount(i.actual_qty, i.rate_paise, i.unit), 0);
  // A background refresh must not silently replace the reviewed unit, packet size or price.
  const previous = useRef({ products, plans });
  const [priceNotice, setPriceNotice] = useState(false);
  const [changedPack, setChangedPack] = useState(false);
  useEffect(() => {
    const prior = previous.current;
    if (products === prior.products && plans === prior.plans) return;
    previous.current = { products, plans };
    if (mode === 'undo') return;
    for (const { product_id: id } of mode === 'move' ? items : lines) {
      const old = prior.products.find((p) => p.id === id),
        current = byId.get(id);
      if (!old || !current || old.unit !== current.unit || old.packet_ml !== current.packet_ml)
        setChangedPack(true);
      if (
        rate(id) !==
        rateFor(
          id,
          recipient.customer_id,
          date,
          recipient.status,
          recipient.delivery_items,
          prior.plans,
          prior.products,
        )
      )
        setPriceNotice(true);
    }
  }, [products, plans, lines, mode, recipient, date]);
  const alreadyShared = ['OPENED', 'SENT'].includes(logOf(source)?.status ?? '');
  const title =
    mode === 'undo'
      ? 'ui.fix.undo'
      : mode === 'move'
        ? 'ui.fix.move'
        : source.status === 'DELIVERED'
          ? 'ui.fix.edit'
          : 'ui.voice.review';
  const action =
    mode === 'undo'
      ? 'ui.fix.undoConfirm'
      : mode === 'move'
        ? 'ui.fix.moveConfirm'
        : source.status === 'DELIVERED'
          ? 'ui.fix.save'
          : 'ui.del.confirm';
  const matches = targets.filter((r) => stopLabel(r).toLowerCase().includes(search.toLowerCase().trim()));
  function message(rows: { product_id: string; qty: number }[]) {
    return buildMessageItems(
      {
        customerName: recipient.customers.name,
        deliveredAt: source.delivered_at ?? date + 'T06:00:00+05:30',
        items: rows.map((i) => {
          const p = byId.get(i.product_id)!;
          return {
            name: source.delivery_items.find((item) => item.product_id === p.id)?.name_at_delivery ?? p.name,
            qty: i.qty,
            unit: p.unit,
          };
        }),
      },
      recipient.customers.language ?? 'en',
    );
  }
  function submit() {
    if (busy || stale || missing || changedPack) return;
    if (mode === 'undo') {
      send({
        rpc: 'correct_delivery',
        params: { ...reasonField, p_source: source.id, p_version: source.version },
      });
      return;
    }
    if (mode === 'move') {
      if (!target || !items.length || items.some((i) => !byId.has(i.product_id))) return;
      send({
        rpc: 'correct_delivery',
        params: {
          ...reasonField,
          p_source: source.id,
          p_version: source.version,
          p_target: target.id,
          p_target_version: target.version,
          p_rates: Object.fromEntries(items.map((i) => [i.product_id, rate(i.product_id)])),
          p_message: message(items.map((i) => ({ product_id: i.product_id, qty: i.actual_qty }))),
        },
      });
      return;
    }
    let payload;
    try {
      payload = toPayload(lines, available);
    } catch {
      setInvalid(true);
      return;
    }
    const expected = Object.fromEntries(
      plans
        .filter((p) => p.customer_id === source.customer_id)
        .map((p) => [p.product_id, (p as Plan & { daily_qty: number }).daily_qty]),
    );
    const once =
      source.status !== 'DELIVERED' &&
      (Object.keys(expected).length !== payload.length || payload.some((i) => !(i.product_id in expected)));
    if (once && !window.confirm(t('upgrade.once'))) return;
    const quoted = payload.map((i) => {
      const p = byId.get(i.product_id)!;
      const prior =
        source.status === 'DELIVERED' &&
        source.delivery_items.find((x) => x.product_id === p.id && (x.actual_qty || x.priced_at));
      const size = prior ? prior.packet_ml_at_delivery : p.packet_ml;
      return { ...i, rate: rate(p.id), unit: p.unit, packet_ml: p.unit === 'packet' ? (size ?? null) : null };
    });
    send({
      rpc: 'save_delivery',
      params: {
        ...reasonField,
        p_delivery: source.id,
        p_version: source.version,
        p_status: 'DELIVERED',
        p_items: quoted,
        p_mode: source.status === 'DELIVERED' ? 'edit' : once ? 'once' : 'regular',
        p_expected: expected,
        p_message: message(payload),
      },
    });
  }
  return (
    <DeliverySheet
      title={t(title)}
      close={close}
      busy={busy}
      footer={
        <>
          {changedPack ? (
            <ErrorBox>{t('ui.fix.size')}</ErrorBox>
          ) : stale || missing ? (
            <ErrorBox>{t('ui.del.stale')}</ErrorBox>
          ) : invalid ? (
            <ErrorBox>{t('ui.del.badQty')}</ErrorBox>
          ) : error ? (
            <ErrorBox>{error}</ErrorBox>
          ) : (
            priceNotice && <ErrorBox>{t('ui.del.price')}</ErrorBox>
          )}
          {mode !== 'undo' && (mode !== 'move' || target) && (
            <div className="flex justify-between gap-2 font-semibold">
              <span>{t('ui.del.total')}</span>
              <span className="text-xl">{money(mode === 'move' ? moveTotal : editTotal)}</span>
            </div>
          )}
          <button
            className={'w-full ' + (mode === 'undo' ? 'btn bg-red-700 text-white' : 'btn-primary')}
            disabled={
              busy ||
              stale ||
              missing ||
              changedPack ||
              (mode === 'move' && (!target || !items.length || items.some((i) => !byId.has(i.product_id))))
            }
            onClick={submit}
          >
            {busy ? t('ui.loading') : t(action)}
          </button>
        </>
      }
    >
      {source.status !== 'PENDING' && (
        <input
          className="input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('upgrade.reason')}
          aria-label={t('upgrade.reason')}
        />
      )}
      <div className="rounded-xl bg-neutral-100 p-3">
        <p className="text-sm text-neutral-600">
          {longDate(date, lang)} · {t('status.' + source.status)}
        </p>
        <h3 className="text-lg font-bold">{source.customers.name}</h3>
        <p className="text-sm">
          {[source.customers.area, source.customers.address, source.customers.phone]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {source.customers.instructions && (
          <p className="mt-1 text-sm text-amber-900">{source.customers.instructions}</p>
        )}
        {items.map((i) => (
          <p className="mt-1 text-sm" key={i.id}>
            {nice(i.products.name)} · {formatQtyShort(i.actual_qty, i.unit, lang)}
          </p>
        ))}
        {items.length > 0 && <p className="text-sm font-semibold">{money(oldTotal)}</p>}
      </div>
      {mode === 'edit' && (
        <>
          {lines.map((x, n) => {
            const p = byId.get(x.product_id);
            if (!p) return null;
            const unit = p.unit;
            const original = items.find((i) => i.product_id === p.id);
            const packSize = original ? original.packet_ml_at_delivery : p.packet_ml;
            return (
              <div key={x.product_id} className="space-y-2 border-b pb-3">
                <div className="flex items-center justify-between gap-2">
                  <b>{productLabel(p)}</b>
                  <button
                    className="btn shrink-0 px-1 text-red-700"
                    disabled={busy}
                    onClick={() => {
                      setInvalid(false);
                      setLines(lines.filter((_, j) => j !== n));
                    }}
                  >
                    <Trash2 size={16} />
                    {t('ui.del.remove')}
                  </button>
                </div>
                <Field label={t(unit === 'ml' ? 'ui.del.qtyL' : 'ui.del.qtyP')}>
                  <input
                    className="input"
                    type="number"
                    min={unit === 'ml' ? 0.001 : 1}
                    step={unit === 'ml' ? 0.001 : 1}
                    inputMode={unit === 'ml' ? 'decimal' : 'numeric'}
                    disabled={busy}
                    value={x.qty}
                    onChange={(e) => {
                      setInvalid(false);
                      setLines(lines.map((l, j) => (j === n ? { ...l, qty: e.target.value } : l)));
                    }}
                  />
                </Field>
                <p className="text-sm">
                  {money(rate(p.id))} × {x.qty || 0} = <b>{money(previewAmount(x, rate(p.id), unit))}</b>
                  {unit === 'packet' && packSize && Number.isInteger(Number(x.qty)) && Number(x.qty) > 0
                    ? ' · ' + (Number(x.qty) * packSize) / 1000 + ' L'
                    : ''}
                </p>
              </div>
            );
          })}
          {free.length > 0 && (
            <select
              className="input"
              disabled={busy}
              aria-label={t('ui.del.add')}
              value=""
              onChange={(e) => {
                setInvalid(false);
                if (e.target.value) setLines([...lines, { product_id: e.target.value, qty: '1' }]);
              }}
            >
              <option value="">{t('ui.del.add')}</option>
              {free.map((p) => (
                <option key={p.id} value={p.id}>
                  {productLabel(p)} · {money(rate(p.id))}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {mode === 'move' && (
        <>
          <p className="text-sm">{t('ui.fix.moveHint')}</p>
          {targets.length ? (
            <>
              <input
                className="input"
                placeholder={t('ui.del.search')}
                aria-label={t('ui.del.search')}
                disabled={busy}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setTargetKey('');
                }}
              />
              <Field label={t('ui.fix.to')}>
                <select
                  className="input"
                  value={target ? targetKey : ''}
                  disabled={busy}
                  onChange={(e) => setTargetKey(e.target.value)}
                >
                  <option value="">{t('ui.voice.chooseCustomer')}</option>
                  {matches.map((r) => (
                    <option key={r.id} value={stopKey(r)}>
                      {stopLabel(r)}
                    </option>
                  ))}
                </select>
              </Field>
            </>
          ) : (
            <ErrorBox>{t('ui.fix.noTarget')}</ErrorBox>
          )}
          {target && (
            <div className="space-y-1 rounded-xl bg-emerald-50 p-3 text-emerald-950">
              <b>{stopLabel(target)}</b>
              {items.map((i) => (
                <p key={i.id} className="text-sm">
                  {nice(i.products.name)} · {formatQtyShort(i.actual_qty, i.unit, lang)} ×{' '}
                  {money(rate(i.product_id))} = {money(lineAmount(i.actual_qty, rate(i.product_id), i.unit))}
                </p>
              ))}
            </div>
          )}
        </>
      )}
      {mode === 'undo' && <p>{t('ui.fix.undoHint')}</p>}
      {source.status === 'DELIVERED' && <p className="text-sm text-neutral-600">{t('ui.fix.payment')}</p>}
      {alreadyShared && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('ui.fix.sent')}</p>
      )}
    </DeliverySheet>
  );
}
