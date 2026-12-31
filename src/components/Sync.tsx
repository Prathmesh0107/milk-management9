import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { jobs, enqueue, discard, replay, retry, type Job } from '../lib/offline';
import { supabase } from '../lib/supabase';
export function useSync(scope: string, load: () => Promise<unknown>) {
  const { t } = useTranslation();
  const [online, setOnline] = useState(navigator.onLine);
  const [items, setItems] = useState<Job[]>([]),
    [status, setStatus] = useState('');
  const running = useRef(false),
    alive = useRef(false);
  const refresh = useCallback(async () => {
    const list = await jobs(scope);
    if (alive.current) setItems(list);
  }, [scope]);
  const sync = useCallback(async () => {
    if (running.current || !navigator.onLine || !globalThis.indexedDB) return;
    running.current = true;
    try {
      const n = await replay(
        scope,
        async (p) => await supabase.rpc('save_delivery', p),
        () => alive.current,
      );
      if (n && alive.current) {
        setStatus(t('upgrade.synced', { n }));
        await load();
      }
      await refresh();
    } catch {
      setStatus(t('upgrade.failed'));
    } finally {
      running.current = false;
    }
  }, [scope, load, refresh, t]);
  useEffect(() => {
    alive.current = true;
    const connect = () => {
      setOnline(true);
      void sync();
    };
    const lost = () => setOnline(false);
    if (globalThis.indexedDB) void refresh().catch(() => setStatus(t('upgrade.failed')));
    void sync();
    window.addEventListener('online', connect);
    window.addEventListener('offline', lost);
    return () => {
      alive.current = false;
      window.removeEventListener('online', connect);
      window.removeEventListener('offline', lost);
    };
  }, [refresh, sync, t]);
  async function queue(name: string, date: string, params: Job['params']) {
    const key = scope + '/' + params.p_delivery;
    await enqueue({ scope, key, date, name, params, status: 'waiting' });
    await refresh();
    setStatus(t('upgrade.local'));
  }
  const panel = (
    <>
      {!online && <div className="card bg-amber-100">{t('upgrade.offline')}</div>}
      {status && <p role="status">{status}</p>}
      {!!items.length && (
        <details className="card bg-amber-50">
          <summary>{t('upgrade.queued', { n: items.length })}</summary>
          {items.map((j) => (
            <div className="border-t py-2" key={j.key}>
              <b>{j.name}</b> · {j.date} · {t('upgrade.' + j.status)} {j.detail}
              {j.status !== 'waiting' && (
                <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(j.params.p_items, null, 2)}</pre>
              )}
              {j.status === 'failed' && (
                <button
                  className="btn-ghost"
                  disabled={!online}
                  onClick={async () => {
                    await retry(j);
                    await sync();
                  }}
                >
                  {t('ui.daily.retry')}
                </button>
              )}
              {j.status === 'review' && (
                <button
                  className="btn-ghost"
                  disabled={!online}
                  onClick={async () => {
                    if (window.confirm(t('upgrade.discard'))) {
                      await discard(j.key);
                      await refresh();
                      await load();
                    }
                  }}
                >
                  {t('upgrade.remove')}
                </button>
              )}
            </div>
          ))}
          <button className="btn-primary" disabled={!online} onClick={() => void sync()}>
            {t('ui.daily.retry')}
          </button>
        </details>
      )}
    </>
  );
  return { panel, online, queue, queued: new Set(items.map((i) => i.params.p_delivery)) };
}
