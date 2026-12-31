import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { supabase } from '../lib/supabase';
import { type DirectoryEntry } from '../lib/autoDelivery';
import { directName } from '../lib/voice';
export function Variants({
  customer: c,
  customers,
  business,
  refresh,
}: {
  customer: DirectoryEntry;
  customers: DirectoryEntry[];
  business: string;
  refresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(''),
    [error, setError] = useState('');
  async function change(id?: string) {
    if (!id && !window.confirm(t('upgrade.learn', { name: c.name, variant: value.trim() }))) return;
    const result =
      id === 'legacy'
        ? await supabase
            .from('customers')
            .update({ voice_alias: null })
            .eq('id', c.id)
            .eq('business_id', business)
        : id
          ? await supabase.from('voice_variants').delete().eq('business_id', business).eq('id', id)
          : await supabase
              .from('voice_variants')
              .insert({ business_id: business, customer_id: c.id, spelling: value.trim() });
    setError(result.error?.message ?? '');
    if (!result.error) {
      setValue('');
      await refresh();
    }
  }
  return (
    <details className="card">
      <summary>{t('upgrade.alias')}</summary>
      {[
        ...(c.voice_variants ?? []),
        ...(c.voice_alias ? [{ id: 'legacy', spelling: c.voice_alias }] : []),
      ].map((v) => (
        <p key={v.id}>
          {v.spelling} {customers.some((x) => x.id !== c.id && directName(x.name, v.spelling)) ? '⚠' : ''}{' '}
          <button className="btn-ghost" onClick={() => void change(v.id)}>
            {t('upgrade.remove')}
          </button>
        </p>
      ))}
      <input
        className="input"
        aria-label={t('upgrade.alias')}
        value={value}
        maxLength={100}
        onChange={(e) => setValue(e.target.value)}
      />
      <button className="btn-ghost" disabled={!value.trim()} onClick={() => void change()}>
        {t('add')}
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
