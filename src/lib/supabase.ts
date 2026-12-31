import { createClient } from '@supabase/supabase-js';
const url = import.meta.env.VITE_SUPABASE_URL as string,
  key = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
if (!url || !key) console.error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY');
export const supabase = createClient(url ?? 'http://invalid', key ?? 'invalid', {
  auth: { detectSessionInUrl: false, flowType: 'implicit' },
});
// Email sessions must not inherit a different customer's signed-in session
// or broadcast a password recovery as a normal login to other tabs.
export const emailClient = () =>
  createClient(url ?? 'http://invalid', key ?? 'invalid', {
    auth: {
      storageKey: 'milk-email-only',
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
// Asia/Kolkata calendar date (YYYY-MM-DD)
export const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
