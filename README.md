# Milk Manager

**Upgrade through migration 017** · Start with [DEPLOYMENT.md](DEPLOYMENT.md), [VERIFICATION.md](VERIFICATION.md), [PROGRESS.md](PROGRESS.md) and [CHANGED-FILES.txt](CHANGED-FILES.txt). The older release notes describe their individual milestones only.

See [AUTH_SETUP.md](AUTH_SETUP.md) for email verification and password reset settings.

Mobile-first web app for a local milk-delivery business (India). React + TypeScript + Vite + Tailwind, Supabase (PostgreSQL + Auth), i18next (English / हिन्दी / मराठी), Render Static Site.

See [DELIVERY_UPDATE.md](DELIVERY_UPDATE.md) for the 010 upgrade, voice commands, corrections and device checks.

## Features
- **Home:** today's deliveries, stock loaded / delivered / remaining per product, daily milk volume, packet counts, sales value and collections. Payments recorded here are for daily customers only; monthly customers pay against a bill.
- **Deliveries:** generate the list, start hands-free auto-save for today, review voice or manual entries, skip, edit, undo or move deliveries and prepare WhatsApp messages.
- **Customers** (register and monthly ledger), **Products** (loose milk in ml/L and packets), **Stock**.
- **Reports:** monthly customer-wise and product-wise consumption; per-customer calendar, date-wise ledger and Khata.
- **Billing** (monthly customers): actual (delivered quantity x rate saved on the delivery) or fixed fee. The current month is an estimate; completed months can be billed once; bills are frozen.
- **Payments:** full or partial, no overpayment, reversal with a reason.
- **WhatsApp:** manual. Opening WhatsApp never marks a message as sent. Demo customers on their demo number get a preview only.

## Setup
1. Node 22.22.2+, then `npm ci`.
2. In the Supabase SQL Editor run, in this order, only the files **not already applied**: `001_schema_and_rls`, `002_demo_batches`, `003_monthly_billing`, `004_stage5_hardening`, `005_packet_only_demo_seed`, `006_delivery_workflow`, `007_product_price_history`, `008_delivery_billing_lock`, `009_delivery_corrections`, `010_route_plans`. See PRICING_NOTES.md before upgrading an existing database to 007. After 010 follow DEPLOYMENT.md for the backup, conflict review, migrations 011–017 and post-upgrade checks. Do not connect this version to a 010 database.
3. Create `.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (publishable/anon key only, never service-role).
4. `npm run dev`, sign up, complete onboarding.

Use these markers as hints for the original 001–010 migrations. Verify against your actual migration history.
```sql
select to_regclass('public.businesses') is not null as m001,
       to_regclass('public.demo_batches') is not null as m002,
       to_regclass('public.payment_reversals') is not null as m003,
       exists(select 1 from pg_trigger where tgname='t_cust_fee') as m004,
       exists(select 1 from pg_trigger where tgname='t_zz_demo') as m005,
       to_regclass('public.delivery_audit') is not null as m006,
       to_regclass('public.product_price_history') is not null as m007,
       to_regprocedure('public.save_delivery_locked(uuid,integer,text,jsonb,text)') is not null as m008,
       to_regprocedure('public.correct_delivery(uuid,integer,uuid,integer,jsonb,text)') is not null as m009,
       to_regprocedure('public.register_route_customer(uuid,jsonb,uuid,integer,date,date,integer)') is not null as m010;
```

### Adding a worker
Create the user under Supabase Authentication, then:
```sql
insert into business_members(business_id,user_id,full_name,role)
select '<business id>', id, 'Worker', 'worker' from auth.users where email = '<worker email>';
```

## Demo data (More → Demo data, owner only)
9 fictional customers (test numbers `+91 99999000NN`), 3 packet products (Cow 500 ml ₹30, Buffalo 500 ml ₹40, Cow 1 L ₹58), last month plus this month to date, stock, paid / part-paid / unpaid bills, one monthly customer (Rajesh) left unbilled to generate live, one paused customer.

- "Today" is the day you load it, so load it on the day of the demonstration.
- Loading twice does nothing. To refresh, Remove and Load again.
- An older demo batch is not replaced automatically: run 005, Remove, then Load.
- Anything recorded against a demo customer (payment, bill, delivery) is demo data and is removed with it. **Never turn a demo customer into a real one.**
- Removal refuses, deleting nothing, if a real record points at a demo record (for example a real customer with a demo product, or records created on demo customers before 005). Investigate; do not force it.

## Testing
- `npm run test:logic` : logic and static checks (Node).
- `npm test` : React component tests (Vitest).
- `npx tsc --noEmit` and `npm run build`.
- `npm run test:sql` : migrations 001-010 and behaviour checks on a disposable local PostgreSQL with a Supabase shim (Linux, root). This script drops and recreates the local database named `mmtest`.

## Deploy (Render)
New → Blueprint (`render.yaml`): `npm ci --include=dev && npm run build`, publish `dist`, SPA rewrite, `NODE_VERSION=22.22.2`. Set the two `VITE_` variables in Render.

### Routing note (iPhone Safari / direct links)
The app uses `HashRouter`, so in-app routes are written after `#` (for example `/#/deliveries`). This prevents the static host from returning a 404 when Safari reloads or restores an app route. The Render `/*` → `/index.html` rewrite is retained as an additional fallback for legacy path URLs and future BrowserRouter use. If the Render service was created manually rather than from this Blueprint, confirm the rewrite is also present in the service dashboard.

## Release checks

Use [VERIFICATION.md](VERIFICATION.md) for the new 001–017 local PostgreSQL runner, simulated browser tests, field checklist and known limits. The earlier SQL runner remains a baseline tool only.
