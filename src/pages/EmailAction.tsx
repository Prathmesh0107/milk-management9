import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { emailClient, supabase } from '../lib/supabase';
import type { EmailLink } from '../lib/emailLink';
import { AccountCard } from './Login';
import { ErrorBox, Field, InfoBox } from '../components/ui';

export default function EmailAction({ link }: { link: EmailLink }) {
  const { t } = useTranslation();
  const client = useRef<ReturnType<typeof emailClient> | null>(null);
  const [stage, setStage] = useState<'loading' | 'signup' | 'recovery' | 'invalid' | 'done'>('loading');
  const [email, setEmail] = useState(''),
    [pass, setPass] = useState(''),
    [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    if (link.kind === 'invalid') {
      setStage('invalid');
      return;
    }
    if (client.current) return;
    const isolated = emailClient();
    client.current = isolated;
    // setSession checks the supplied credentials against Supabase. No fallback to
    // the regular app session, even when an expired link is opened while logged in.
    isolated.auth
      .setSession({ access_token: link.access_token, refresh_token: link.refresh_token })
      .then(({ data, error }) => {
        if (error || !data.session || !data.user?.email) {
          setStage('invalid');
          return;
        }
        setEmail(data.user.email);
        setStage(link.kind);
      })
      .catch(() => setStage('invalid'));
  }, [link]);
  function home() {
    window.location.replace('/');
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !client.current) return;
    setError('');
    if (stage === 'recovery' && pass !== repeat) {
      setError(t('ui.auth.mismatch'));
      return;
    }
    setBusy(true);
    try {
      const auth = client.current.auth;
      const { data } = await auth.getSession();
      if (!data.session || data.session.user.email !== email) {
        setStage('invalid');
        return;
      }
      if (stage === 'signup') {
        const result = await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        if (result.error || !result.data.session) {
          setStage('invalid');
          return;
        }
        home();
      } else if (stage === 'recovery') {
        const result = await auth.updateUser({ password: pass });
        if (result.error) {
          if (result.error.status === 401 || result.error.status === 403) setStage('invalid');
          else setError(result.error.message);
          return;
        }
        setPass('');
        setRepeat('');
        setStage('done');
        await auth.signOut({ scope: 'local' }).catch(() => {});
      }
    } catch {
      setError(t('ui.auth.network'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AccountCard title={t(stage === 'loading' ? 'ui.loading' : 'ui.auth.' + stage)}>
      {email && <p className="break-all text-sm text-neutral-700">{email}</p>}
      {stage === 'invalid' && <ErrorBox>{t('ui.auth.expired')}</ErrorBox>}
      {stage === 'done' && <InfoBox>{t('ui.auth.changed')}</InfoBox>}
      {(stage === 'signup' || stage === 'recovery') && (
        <form onSubmit={submit} className="space-y-4">
          {stage === 'recovery' && (
            <>
              <p className="text-sm">{t('ui.auth.length')}</p>
              <Field label={t('ui.auth.new')}>
                <input
                  type="password"
                  className="input"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  disabled={busy}
                  value={pass}
                  onChange={(e) => setPass(e.target.value)}
                />
              </Field>
              <Field label={t('ui.auth.repeat')}>
                <input
                  type="password"
                  className="input"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  disabled={busy}
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </Field>
            </>
          )}
          {error && <ErrorBox>{error}</ErrorBox>}
          <button disabled={busy} className="btn-primary w-full bg-emerald-700">
            {t(busy ? 'ui.loading' : stage === 'recovery' ? 'ui.auth.save' : 'ui.auth.continue')}
          </button>
        </form>
      )}
      {stage !== 'loading' && (
        <button disabled={busy} className="btn-ghost w-full" onClick={home}>
          {t(stage === 'done' || stage === 'invalid' ? 'ui.auth.back' : 'cancel')}
        </button>
      )}
    </AccountCard>
  );
}
