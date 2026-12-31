import React from 'react';
import {Recovery} from './components/Recovery';
import ReactDOM from 'react-dom/client';
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom';
import './index.css';
import './lib/i18n';
import { AuthProvider, useAuth } from './lib/auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import Onboarding from './pages/Onboarding';
const Customers=React.lazy(()=>import('./pages/Customers'));
const Products=React.lazy(()=>import('./pages/Products'));
const Stock=React.lazy(()=>import('./pages/Stock'));
import Dashboard from './pages/Dashboard';
const DemoData=React.lazy(()=>import('./pages/DemoData'));
const Deliveries=React.lazy(()=>import('./pages/Deliveries'));
const Messages=React.lazy(()=>import('./pages/Messages'));
const Reports=React.lazy(()=>import('./pages/Reports'));
const CustomerAccount=React.lazy(()=>import('./pages/CustomerAccount'));
import {useTranslation} from 'react-i18next';
function Gate() {
  const {t}=useTranslation();
  const {members,choose,failure,refresh,can}=useAuth();
  const { session, loading, businessId, role } = useAuth();
  if (loading) return <p className="p-6">Loading…</p>;
  if(failure)return <main className="card"><p role="alert">{t('upgrade.lookup')} · {failure}</p><button className="btn-primary" onClick={()=>void refresh()}>{t('ui.daily.retry')}</button></main>;
  if (!session) return <Login />;
  if(!businessId && members.length>1)return <main className="card space-y-3"><h1>{t('upgrade.select')}</h1>{members.map(m=><button className="btn-primary w-full" key={m.business_id} onClick={()=>choose(m.business_id)}>{m.businesses?.name} · {m.role}</button>)}</main>;
  if (!businessId) return <Onboarding />;
  return (
    <React.Suspense fallback={<p role="status" className="p-6">Loading…</p>}><Routes key={businessId}>
      <Route element={<Layout />}>
        {can('finance') && <Route path="/dashboard" element={<Dashboard />} />}
        {role==='owner' && <Route path="/demo" element={<DemoData />} />}
        <Route path="/deliveries" element={<Deliveries />} />
        {role!=='worker' && <Route path="/customers" element={<Customers />} />}
        {can('products') && <Route path="/products" element={<Products />} />}
        {role!=='worker' && <Route path="/stock" element={<Stock />} />}
        <Route path="/whatsapp" element={<Messages />} />
        {role !== 'worker' && can('finance') && <Route path="/reports" element={<Reports />} />}
        {role !== 'worker' && can('finance') && <Route path="/reports/:customerId" element={<CustomerAccount />} />}
        <Route path="*" element={<Navigate to={!can('finance') ? '/deliveries' : '/dashboard'} replace />} />
      </Route>
    </Routes></React.Suspense>
  );
}
import EmailAction from './pages/EmailAction';
import { readLink } from './lib/emailLink';
const link = readLink(new URL(window.location.href));
if (link) window.history.replaceState(null, '', window.location.pathname);
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><Recovery>
    {link ? (
      <EmailAction link={link} />
    ) : (
      <HashRouter>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </HashRouter>
    )}
  </Recovery></React.StrictMode>,
);
if(import.meta.env.PROD&&'serviceWorker' in navigator&&!link)void navigator.serviceWorker.register('/sw.js').catch(()=>console.warn('Offline shell unavailable'));
