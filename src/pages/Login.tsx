import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Milk } from 'lucide-react';
import LanguageSelect from '../components/LanguageSelect';
import { ErrorBox, InfoBox, Field } from '../components/ui';
import { supabase } from '../lib/supabase';
import { emailReturnUrl } from '../lib/emailLink';

export function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-bold text-emerald-900">
          <Milk aria-hidden />
          Milk Manager
        </div>
        <LanguageSelect />
      </div>
      <section className="card space-y-4 shadow-sm">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {children}
      </section>
    </main>
  );
}

type Mode = 'login' | 'register' | 'forgot' | 'resend';
export default function Login() {
  const { t } = useTranslation();
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState('');
  const [mode, setMode] = useState<Mode>('login');
  const [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(''),
    [error, setError] = useState('');
  const go = (next: Mode) => {
    setMode(next);
    setError('');
    setMsg('');
    setPassword('');
  };
  const title = t(mode === 'forgot' ? 'ui.auth.reset' : mode === 'resend' ? 'ui.auth.resend' : mode);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setMsg('');
    const address = email.trim(),
      emailRedirectTo = emailReturnUrl();
    try {
      const result =
        mode === 'login'
          ? await supabase.auth.signInWithPassword({ email: address, password })
          : mode === 'register'
            ? await supabase.auth.signUp({ email: address, password, options: { emailRedirectTo } })
            : mode === 'forgot'
              ? await supabase.auth.resetPasswordForEmail(address, { redirectTo: emailRedirectTo })
              : await supabase.auth.resend({ email: address, type: 'signup', options: { emailRedirectTo } });
      if (result.error) setError(result.error.message);
      else if (mode !== 'login') {
        setPassword('');
        setMsg(t(mode === 'forgot' ? 'ui.auth.resetSent' : 'ui.auth.verifySent'));
      }
    } catch {
      setError(t('ui.auth.network'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AccountCard title={title}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('email')}>
          <input
            className="input"
            type="email"
            autoComplete="username"
            required
            disabled={busy}
            placeholder={t('email')}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setMsg('');
              setError('');
            }}
          />
        </Field>
        {(mode === 'login' || mode === 'register') && (
          <Field label={t('password')}>
            <input
              className="input"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              disabled={busy}
              minLength={mode === 'register' ? 8 : undefined}
              placeholder={t('password')}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        )}
        {mode === 'register' && <p className="text-sm">{t('ui.auth.length')}</p>}
        {msg && <InfoBox>{msg}</InfoBox>}
        {error && <ErrorBox>{error}</ErrorBox>}
        <button className="btn-primary w-full bg-emerald-700" disabled={busy}>
          {busy ? t('ui.loading') : mode === 'forgot' ? t('ui.auth.send') : title}
        </button>
      </form>
      <div className="flex flex-wrap justify-between gap-2">
        <button
          className="min-h-11 font-medium text-emerald-800"
          disabled={busy}
          onClick={() => go(mode === 'login' ? 'register' : 'login')}
        >
          {t(mode === 'login' ? 'register' : 'login')}
        </button>
        {mode === 'login' && (
          <button className="min-h-11 text-emerald-800" disabled={busy} onClick={() => go('forgot')}>
            {t('ui.auth.forgot')}
          </button>
        )}
      </div>
      {mode !== 'resend' && (
        <button className="btn-ghost w-full text-sm" disabled={busy} onClick={() => go('resend')}>
          {t('ui.auth.resend')}
        </button>
      )}
      <details className="border-t pt-3 text-sm text-neutral-700">
        <summary className="cursor-pointer py-2 font-medium">{t('ui.auth.lost')}</summary>
        <p>{t('ui.auth.help')}</p>
      </details>
    </AccountCard>
  );
}
