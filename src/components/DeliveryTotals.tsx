import { useTranslation } from 'react-i18next';
import { Droplets, ChevronDown } from 'lucide-react';
import { deliveredTotals, productSales, type ItemRow, type ProductRow } from '../lib/dashboard';
import { formatQtyShort, uiLang } from '../lib/ui';

export const money = (p: number) =>
  '₹' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export default function DeliveryTotals({
  items,
  products,
  today,
  showMoney,
}: {
  items: ItemRow[];
  products: ProductRow[];
  today: boolean;
  showMoney: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = uiLang(i18n.language);
  const total = deliveredTotals(items);
  const sold = productSales(items, products);
  return (
    <section className="rounded-2xl bg-emerald-900 px-4 py-3 text-white" data-testid="delivery-totals">
      <div className="flex items-center gap-2 text-sm font-medium text-emerald-100">
        <Droplets size={18} aria-hidden />
        {t(today ? 'ui.daily.today' : 'ui.daily.day')}
      </div>
      <div className="mt-1 flex flex-wrap justify-between gap-x-4 gap-y-1">
        <div>
          <div className="text-2xl font-semibold tabular-nums">
            {total.unknownPackets && !total.ml ? '—' : total.ml / 1000 + ' L'}
          </div>
          <p className="text-sm text-emerald-100">{formatQtyShort(total.packets, 'packet', lang)}</p>
        </div>
        {showMoney && (
          <div className="text-right">
            <div className="text-2xl font-semibold tabular-nums">{money(total.paise)}</div>
            <p className="text-sm text-emerald-100">{t('ui.daily.value')}</p>
          </div>
        )}
      </div>
      {total.unknownPackets > 0 && (
        <p className="mt-2 text-sm text-amber-100">{t('ui.daily.unknown', { n: total.unknownPackets })}</p>
      )}
      {sold.length > 0 && (
        <details className="group mt-2 border-t border-white/20">
          <summary className="flex min-h-[40px] cursor-pointer items-center justify-between pt-1 text-sm font-medium">
            {t('ui.daily.byProduct')}
            <ChevronDown size={17} className="group-open:rotate-180" aria-hidden />
          </summary>
          {sold.map((x) => (
            <div key={x.product_id} className="flex justify-between gap-3 py-1 text-sm">
              <span>
                {x.name.replace(/^Demo: /, '')} · {formatQtyShort(x.qty, x.unit, lang)}
              </span>
              {showMoney && <b className="shrink-0">{money(x.amount_paise)}</b>}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}
