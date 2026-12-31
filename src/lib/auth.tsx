import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { forgetRoute } from './offline';
export type Role = 'owner' | 'admin' | 'worker';
type Membership = {
  business_id: string;
  role: Role;
  full_name: string;
  businesses: { name: string };
  permissions?: string[];
};
type Ctx = {
  session: Session | null;
  loading: boolean;
  businessId: string | null;
  role: Role | null;
  name: string;
  refresh: () => Promise<void>;
  members: Membership[];
  choose: (id: string) => void;
  failure: string;
  can: (key: string) => boolean;
};
const C = createContext<Ctx | null>(null);
export function useAuth() {
  const v = useContext(C);
  if (!v) throw Error('AuthProvider required');
  return v;
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null),
    [loading, setLoading] = useState(true),
    [failure, setFailure] = useState('');
  const [members, setMembers] = useState<Membership[]>([]),
    [selected, choose] = useState('');
  const seq = useRef(0),
    user = useRef(''),
    known = useRef<Membership[]>([]);
  const current = members.find((x) => x.business_id === selected);
  async function load(s: Session | null) {
    const id = ++seq.current;
    const uid = s?.user.id ?? '';
    const changed = uid !== user.current;
    if (changed) {
      if (user.current) {
        for (const m of known.current) void forgetRoute(user.current + '/' + m.business_id).catch(() => {});
        localStorage.removeItem('milk-member/' + user.current);
      }
      user.current = uid;
      known.current = [];
      setMembers([]);
      choose('');
      setLoading(true);
    }
    setSession(s);
    setFailure('');
    if (!s) {
      setLoading(false);
      return;
    }
    const key = 'milk-member/' + uid;
    try {
      let list: Membership[];
      if (navigator.onLine) {
        const { data, error } = await supabase
          .from('business_members')
          .select('business_id,role,full_name,permissions,businesses(name)')
          .eq('user_id', uid)
          .eq('active', true);
        if (error || !data) throw Error(error?.message ?? 'Membership lookup failed');
        list = data as unknown as Membership[];
        if (id !== seq.current) return;
        try {
          localStorage.setItem(key, JSON.stringify({ at: Date.now(), list }));
        } catch {}
      } else {
        const cached = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (
          !cached?.list?.length ||
          Date.now() - cached.at > 86400000 ||
          (s.expires_at ?? 0) * 1000 <= Date.now()
        )
          throw Error('Reconnect to verify your account');
        list = cached.list;
      }
      known.current = list;
      setMembers(list);
      choose((prev) =>
        list.length === 1 ? list[0].business_id : list.some((m) => m.business_id === prev) ? prev : '',
      );
    } catch (e) {
      if (id === seq.current) {
        setMembers([]);
        setFailure((e as Error).message);
      }
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }
  useEffect(() => {
    let timer: number;
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      clearTimeout(timer);
      if (!s || s.user.id !== user.current) setLoading(true);
      if (event === 'TOKEN_REFRESHED' && s && user.current === s.user.id) {
        setSession(s);
        return;
      }
      timer = window.setTimeout(() => void load(s), 0);
    });
    const refresh = () => {
      void supabase.auth.getSession().then(({ data, error }) => {
        if (error) {
          setFailure(error.message);
          setLoading(false);
        } else void load(data.session);
      });
    };
    window.addEventListener('online', refresh);
    return () => {
      seq.current++;
      clearTimeout(timer);
      sub.subscription.unsubscribe();
      window.removeEventListener('online', refresh);
    };
  }, []);
  const can = (key: string) =>
    current?.role === 'owner' || (current?.role === 'admin' && !!current.permissions?.includes(key));
  return (
    <C.Provider
      value={{
        session,
        loading,
        businessId: current?.business_id ?? null,
        role: current?.role ?? null,
        name: current?.full_name ?? '',
        members,
        choose,
        can,
        failure,
        refresh: () => load(session),
      }}
    >
      {children}
    </C.Provider>
  );
}
