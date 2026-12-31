# Milk Manager • deployment guide

**30 December 2026 · Staging candidate, schema 017**

Use MilkManager-Upgrade.zip. Extract it first. The folder containing package.json is the project root. The checkpoint ZIPs are historical source snapshots for comparison. Only the final package includes all the fixes, checks and instructions. No live database, GitHub repository or hosting service was changed.

## What you need to change

| Task | Required action |
|---|---|
| Back up the database | Yes. Test a restore into a private staging environment before upgrading production. |
| Replace GitHub files | Yes. Use a new branch, review the change list and keep the last good commit. |
| Run SQL | Yes. The starting point for this upgrade is 010. Apply 011 through 017 in order. |
| Supabase settings | Verify email URLs, database extension availability and access roles. Keep RLS enabled. |
| Render | Check build, publish directory, rewrite, HTTPS and the two public variables. Redeploy after SQL. |
| New environment variables | None. Use separate staging and production values. |
| Clear cache | Usually no. Sync first. Close every app tab and reopen online to get the new version. Clearing site data can destroy pending deliveries. |

## 1. Make a safe copy

1. Use a separate Supabase project and a separate Render site for staging. Use fictitious customers or a restricted, anonymized restore. Disable automatic deployments to the live site while preparing the release.
2. Record the working Git commit, Render settings, Supabase project reference and migration history privately. Check that you can restore a consistent database backup with roles, schema, policies, functions and data. Keep Auth settings, user links and any separate storage in your recovery plan. CSV exports alone cannot restore the database.
3. Have workers open Deliveries online and verify that all pending entries and review items are resolved. Close old versions. Pause new writes during the final backup, SQL work and reconciliation. Schedule this outside the morning route.
4. Check the migration history against the files in supabase/migrations. README.md includes a query for 001–010. A marker alone cannot certify the whole migration. For an empty project run 001–010 first, in numeric order. For an older project read PRICING_NOTES.md before 007 to identify negotiated prices. Never reapply a file already committed. If the installed SQL differs, reconcile it on staging before proceeding.

## 2. Review the data before upgrading

In the matching Supabase project, open SQL Editor. Run the entire contents of each check individually. Use a database administrator account. Save the results privately.

1. Run **supabase/checks/before_011.sql**. Stop for overlapping active plans, backwards date ranges, duplicate stock allocations or products linked across businesses. The first five result sets must be empty. Separate customer products may overlap. Dates for the same product include both endpoints.
2. If two plans conflict, ask the owner which quantities, special rate and effective date are correct. Document both existing records. For an approved replacement, the earlier plan normally ends one day before the new start. For stock, reconcile actual opening, load and wastage against the physical register. A repeated entry may be a correction. Do not sum or delete duplicates automatically. Rehearse and approve a data-specific repair, then rerun the checks.
3. Review missing historical sizes and prior negative stock approvals separately. Migration 009 may already have estimated some historic sizes. Verify against the original records. These upgrades cannot reconstruct missing evidence. Legacy approvals without a verified approver require review.
4. Run **supabase/checks/reconcile.sql** and save the baseline counts and amounts. Paise divided by 100 gives rupees. Keep the baseline private and repeat this check before and after the actual cutover.

## 3. Apply the database changes

Run each file below in its own SQL Editor execution. Wait for success, record the filename, then continue. Migration 011 needs btree_gist, and 013 uses a security-invoker view. Use PostgreSQL 15 or newer. The local run used 17. Never run the files under supabase/tests on a hosted database.

| Order | File in supabase/migrations | Main change |
|---|---|---|
| 1 | 011_periods_and_routes.sql | Plan boundaries, packet history, stock uniqueness, transactional routes |
| 2 | 012_delivery_transactions.sql | Stock checks, edits, moves, corrections and audit records |
| 3 | 013_route_reads.sql | Read indexes, outstanding balances and receipts |
| 4 | 014_voice.sql | Confirmed pronunciations and stale directory checks |
| 5 | 015_access.sql | Staff permissions, business isolation and demo stock |
| 6 | 016_operations.sql | Forecast, closing, reminders and correction history |
| 7 | 017_assignment_guard.sql | Check live assignment on repeat saves, changes and corrections |

Run **supabase/checks/after_017.sql**. Stop if an exception appears. Review pending stops with no lines, including intentional one-time stops. Regenerate eligible routes to repair missing plan lines after reconciliation. Review old approvals. Rerun **reconcile.sql** before allowing any new writes. Customer counts, existing plans, quantities, sales, bills, receipts and stock totals should match their previous values. Investigate every unexplained change.

## 4. Deploy the matching website

1. In a fresh branch of the existing repository, copy the extracted files into the app root. Keep the existing .git folder and private local settings out of this upload. Check CHANGED-FILES.txt and review the diff. Do not upload the ZIP as the site, node_modules, dist, backups or .env files.
2. For local development set VITE_SUPABASE_URL to the staging project URL and VITE_SUPABASE_ANON_KEY to its browser-safe publishable or anon key in an untracked .env. Never put a service-role key, database password or secret key in Vite. Use Node 22.22.2 or a compatible newer release. In the project root run the commands below.

```sh
npm ci --include=dev
npm run test:logic
npm test
npm run build
npm run dev
```

3. In Render choose a static site. Connect the staging branch. Use the folder containing package.json, build command `npm ci --include=dev && npm run build`, publish directory `dist`, and a **rewrite** from `/*` to `/index.html`. The supplied render.yaml pins NODE_VERSION to 22.22.2. Set the same two VITE variables for this environment. A changed variable takes effect after a new build.
4. Deploy at the HTTPS site root. Open /sw.js and verify that it serves JavaScript. Refresh /#/deliveries and test a direct link. The offline shell is built for production builds. A development server alone will not test it.
5. In Supabase Authentication → URL Configuration, use the exact HTTPS root ending in / as the Site URL for a dedicated project. Add the permitted root to Redirect URLs. Preserve valid URLs for other apps. Keep email confirmation enabled. Use the standard ConfirmationURL in both templates. Follow AUTH_SETUP.md for fresh confirmation, reset, expired-link and sign-out checks. Test in a phone browser too.

## 5. Configure how the dairy works

- **Stock.** Missing stock records are allowed by default for businesses that do not track inventory. For a dairy that tracks every packet, load stock first and turn on **Stock → Require stock before delivery**. A worker-specific allocation takes priority over shared stock. A recorded shortage blocks the sale unless the owner or a manager with explicit negative-stock rights enters a reason in Notes. The approval covers that allocation for that day. Review and clear it once stock is reconciled. There is no automatic carry-over.
- **Staff.** The existing admin role is the manager. The default rights are products and finance. Review business_members.permissions with the owner before opening access. The available codes are products, finance, prices, staff and negative. Grant only those needed. Provision accounts and memberships through the administrator process in README.md. The app has no invitation wizard. Workers can see assigned and shared stops and the operational information needed to deliver. Assign every private route explicitly. A user with several memberships chooses a business.
- **Plans and vacations.** Use the customer profile to set the delivery order, vacation dates and confirmed full-name spellings. A vacation includes the last day away. Only one interval is stored per customer. Use a new product for a changed packet size. Schedule a replacement for a new plan or price agreement. Use a one-time order for an exceptional delivery. Fixed subscriptions keep the agreed fee.
- **Voice.** Use Test mic first. Choose the speech language. Try the full name and a clear command. For identical names add the exact area, or review manually. A spoken confirmation approves the proposed action. Save spelling variants separately as the owner. Use manual review for multiple products. Speech support varies, can need internet and may send audio to the browser provider. Get consent. Milk Manager does not save raw audio.
- **Offline.** On a trusted phone, open today's route online before leaving. A valid session, recently checked membership and cached route are required. Manual new deliveries and skips can queue locally. Reconnect with Deliveries open. Retry failed submissions. For review items compare the server record, price and stock before discarding the local request or re-entering a corrected one. Pending entries belong to the same account, business, browser and device. They survive logout. Never clear site data or uninstall with unresolved entries.
- **Reports.** Compare sales to delivered items, collections to unreversed payments and current outstanding to the ledger. The next day's forecast uses scheduled plans. Actual orders can differ. Record WhatsApp sends manually. Opening a reminder only records the opening. Keep exports private.

## 6. Decide whether to go live

Run the field checklist in VERIFICATION.md on staging. Repeat the backup, SQL and deployment sequence against the intended production project only after sign-off. Start with one short route and a paper cross-check. Compare every delivery, packet count and balance before expanding. Stop for a wrong automatic charge, unauthorized record, lost entry, duplicate or unexplained financial difference.

## Recovery

- If a SQL file fails, stop. Each new migration has its own transaction. Check which earlier files committed. Roll back any open failed transaction in that session. Fix the cause on staging and resume at the first uncommitted file. Do not replay successful migrations.
- If the website fails, keep writes paused. Check build logs, project URL, public key, rewrite and installed SQL. A frontend-only rollback is safe only with a schema-compatible build. The original 010 client expects different database responses.
- For a database rollback before writes resume, restore the verified pre-upgrade backup to an isolated target, compare the saved totals, restore the matching previous site and verify access before switching traffic. Do not drop the new tables or policies by hand.
- If any new entries have already arrived, preserve a second backup, queued phones and audit history. Reconcile subsequent changes by customer, delivery ID, date, payment and version before switching. Prefer a tested forward fix. Restoring an old snapshot without reconciling would lose those entries.
