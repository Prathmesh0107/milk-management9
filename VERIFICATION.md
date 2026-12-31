# Milk Manager • verification and handover

**30 December 2026** · Local release candidate. The hosted database, Render service, email delivery, microphone and physical phones were outside this verification. No production sign-off is implied.

## What changed and why

| Stage | What could go wrong | Change and remaining boundary |
|---|---|---|
| 1 · Plans | Different rows supplied quantity and price. Unassigned stock rows could repeat because a missing worker was treated as distinct. | SQL 011 excludes intersecting active periods per customer and product, supports explicit replacement and guards the shared stock key. Keep the conflict report for owner decisions. |
| 1 · Deliveries | Separate writes could leave empty stops. A pause after generation or two buyers of the final packet could invalidate the screen. | Generation and repair are transactional. SQL 012 serializes competing changes for a business day, checks the customer, bill, payment, version, plan, price and stock, and returns the updated stop. A very busy business should measure lock waits. |
| 1 · History | Current product details could change the displayed volume of an old delivery. | Use the stored packet size, unit, rate and new name snapshot. Referenced sizes are locked. Old names without a snapshot may still use the catalogue. |
| 2 · Performance | Each save reloaded multiple datasets and a large route mounted every card. | Apply returned rows, render a moving window, lazy-load pages, aggregate balances in SQL 013 and refresh changed stops. Full reads still occur on entry, focus, reconciliation, errors and sync. Other-device changes can take time to appear. |
| 3 · Speech | A plausible nearby name could cause a charge. Partial results and late repeats could produce unintended actions. | Compare full names across the authorized register, including off-route names. Cache normalized tokens. Require separation, confirmations or manual selection. SQL 014 scopes variants and checks registration count and the target name. Equal-count changes to other names or aliases still depend on refresh. |
| 4 · Connectivity | A failed request could leave staff unsure whether an order was saved. A membership error could resemble first use. | Partition a minimal route and local queue by user and business. Verify returned version and item details. Show failures separately from onboarding. SQL 015 limits reads and writes by role. |
| 5 · Operations | Tomorrow's requirements and daily reconciliation needed separate calculations. | SQL 016 adds expected quantities, sales, collections, inventory, reminders and correction history. Reports shows the latest 30 activity events. The outstanding figure is current, even when viewing an older day. |
| 6 · Mobile | Dense controls and long lists made it difficult to select the correct stop. | Larger actions, pending-first route order, area and address grouping, worker and text filters, visible status and reload recovery. Building grouping depends on consistent address text. |
| 7 · Reassignment | A stale shared stop could remain usable when its customer moved to another worker. | SQL 017 checks current access under a customer lock. Repeat, edit and undo regression tests passed. |
| 8 · Release | Deploying an older schema with the new client can break response handling. | Deploy the matching final code and database together. DEPLOYMENT.md includes preflight, cutover, rollback and recovery. |

All checkpoints use the original stack, dependencies, Render configuration and environment variable names. Stage 1 introduces 011–012, stages 2–5 add 013–016 respectively, stage 6 changes the UI, stage 7 adds 017, and stage 8 adds documentation and reconciliation. Each checkpoint includes its cumulative source. See release/changes-N.txt for each stage and CHANGED-FILES.txt for the net diff from the uploaded ZIP. Do not deploy an intermediate snapshot.

## Test evidence

| Check | Supplied build | Final build |
|---|---|---|
| Node logic and source checks | 134 passed | 155 passed, 0 failed |
| Vitest component and integration checks | 98 passed | 105 passed, 0 failed |
| TypeScript and production build | Passed | Passed, large entry chunk warning |
| Main JS, decimal kB | 719.82, gzip 203.52 | 593.74, gzip 170.72 |
| PostgreSQL | Original suites through 010 | New clean install through 017, transaction, role, business, contention and scale checks passed |

Node 24.24.0 was used locally. Render's pinned Node 22.22.2 environment still needs a staging build. The entry size excludes lazy chunks. The service worker also caches static chunks after installation. The entry remains over Vite's 500 kB warning threshold.

The original local PostgreSQL 17.12 baseline used the project's Auth shim with the host launcher adapted to a non-root instance. It reported 61 core, 28 demo and 27 correction checks plus phase, route and concurrency scripts. Those counts refer to 001–010. The upgraded runner uses the new RPC signatures. Existing browser fixtures were adjusted for the new generation call and plan data, a fuzzy-name test now requires a spoken confirmation, and a static balance assertion follows the aggregation into SQL. Original results and new checks are not a claim that the old SQL harness runs unchanged on 017.

The final SQL run included replacing a ₹35 special plan with a ₹41 regular plan, two packets for ₹82, three for ₹123 at the locked rate after a catalogue change, and an earlier two-packet delivery at ₹70. It checked the saved 500 ml size, renamed products, billed totals, stock allocation, rollback on an injected item failure, sold-out and cancellation behavior, paused and inactive customers, stale voice and offline quotes, a move, two businesses and a concurrent last-packet race. One worker succeeded and one was refused. A separate preflight on deliberately conflicting 010 data refused 011 and left two plans and two stock rows intact.

### Browser measurements

Each pair is the uploaded build → final build. One sample per size, Chromium at 360 × 760, same synthetic data and intercepted Supabase responses. The first measurement spans navigation to the first visible delivery card. Save time runs from the automated confirmation click to visible success. It includes browser scheduling and excludes opening the dialog. Requests count REST calls during this save, excluding OPTIONS. Bytes are uncompressed fixture response bodies. The small synthetic reply lacks some real row, audit and WhatsApp fields. These numbers cannot predict actual transfer costs or server latency.

| Customers | First card ms | Confirm to success ms | REST calls | Response bytes | Page elements after save |
|---:|---:|---:|---:|---:|---:|
| 100 | 282 → 232 | 192 → 83 | 5 → 1 | 79,663 → 517 | 1,508 → 277 |
| 500 | 308 → 398 | 536 → 98 | 5 → 1 | 400,063 → 517 | 6,708 → 277 |
| 1,000 | 434 → 418 | 1,035 → 85 | 8 → 1 | 800,569 → 517 | 13,189 → 277 |
| 2,000 | 924 → 517 | 3,217 → 103 | 8 → 1 | 1,611,566 → 517 | 26,189 → 277 |

The 500-person first load was slower in this run. Under a separate 4× Chromium CPU slowdown, confirm-to-success times for 100, 500, 1,000 and 2,000 were 286, 246, 266 and 267 ms for the new build. The original build recorded 656, 3,148 and 7,059 ms on the repeat with longer timeouts, then exceeded the 30-second click limit at 2,000. CPU slowdown does not simulate phone RAM, radio conditions or battery throttling.

| Rows | Simple in-memory filter p95 ms | Exact synthetic transcript resolution p95 ms |
|---:|---:|---:|
| 100 | 0.05 → 0.04 | 5.12 → 1.81 |
| 500 | 0.04 → 0.04 | 8.62 → 1.80 |
| 1,000 | 0.11 → 0.13 | 18.81 → 3.54 |
| 2,000 | 0.27 → 0.16 | 51.79 → 7.30 |

These Node microbenchmarks use the 24th sorted time of 25 calls. The filter excludes debounce, React and drawing. The resolver excludes audio, recognition, network, confirmation and database writes. It uses synthetic exact names, so it does not bound fuzzy matching. The 15 positive transcript fixtures and 60 generated registrations in tests/safety.test.ts matched their expected actions. Nine negative or invalid inputs were rejected there. These controlled cases do not measure field accuracy. Transcription accuracy and speech latency are unmeasured.

The local database used 2,000 active plans, 18,300 delivered stops over 183 days for 100 customers and 24,000 receipts across 12 roughly monthly intervals. Multiple workers were tested separately. Final generation took 310.884 ms and retry took 180.140 ms with zero new items. The indexed recent-stop query took 0.096 ms and outstanding aggregation 38.838 ms. These are single local measurements with synthetic data under the test database role. See release/postgresql.txt for plans and measurements. No equivalent 010 set-based generation RPC exists.

The delivery page fit widths 320, 360, 375, 390, 412, 768 and 1440 without document overflow. Fifty simulated scroll jumps kept under 25 rendered cards. Thirty consecutive saves survived offline reload with 60 packets, 30 litres and ₹2,460. After forced garbage collection the JS heap rose from 5.85 to 7.30 MB and listeners stabilized at 213 in the last three samples. This is too short to rule out growth across a morning. Another test queued a manual delivery without a network write, reloaded offline and sent exactly one save on reconnection. Reconnection also triggered two route read cycles.

## Reproduce locally

Run the Node commands in DEPLOYMENT.md. For the synthetic microbenchmark use `node tests/benchmark.mjs`. The production dependencies did not change.

Use only a fresh, isolated local PostgreSQL cluster with a local superuser, psql, Bash and btree_gist. The shim creates test roles. With a new empty database and no production connection settings, run the following from the project root.

```sh
createdb -h 127.0.0.1 milk_upgrade_test
PGHOST=127.0.0.1 PGDATABASE=milk_upgrade_test bash supabase/tests/verify-upgrade.sh
```

The older npm run test:sql command is strictly for the baseline and recreates a local database named mmtest. Never target real data with either test harness.

Optional browser checks require a separate Python environment with Playwright and Chromium. Build a clean local copy with **no .env or VITE variables** so that the fake session uses the expected placeholder. Never point these scripts at a hosted site. CHROMIUM may hold a local executable path. CPU_RATE=4 enables the additional slowdown run.

```sh
python tests/browser/browser.py dist
python tests/browser/stress.py dist
python tests/browser/offlinebrowser.py dist
```

## Staging sign-off checklist

1. Test a restore, resolve conflict reports and compare the read-only reconciliation results. Check prepared 010 data as well as an empty install. Verify PostgREST relationships and grants through the browser with two businesses, owner, restricted manager and two workers. Repeat after moving an assignment while another phone is offline. Try a revoked account after reconnecting.
2. Create a customer during a microphone session. Verify the new stop, different starting dates, no duplicates after retries and no delivery while away. Confirm the first delivery after resumption. Try a one-day change, multi-product stop, special rate, ₹41 price change, size change via a new product, correction, partial payment, reversal, fixed fee and closed-month rejection.
3. Stage the last packet on two phones. Confirm only one successful sale. Compare physical stock with the report after edits, skip, undo, move and reasoned override. Reconcile daily sales and collections separately. Check tomorrow's expected load, worker splits, printable output and all CSVs. Check that WhatsApp opening never confirms a send.
4. In Test mic use consenting speakers, quiet and outdoor noise, Marathi, Hindi, English and mixed language. Include similar names, repeated phrases, negatives, split commands, duplicate full names with areas, microphone denial, Bluetooth interruptions and a screen lock. Separately log intended words, transcript, expected action, proposed action, decision, elapsed recognition time and save result. Use pseudonyms. Measure transcription word errors against the intended words separately from correct actions given the actual transcript. Count wrong automatic charges and duplicates separately. Any wrong charge blocks hands-free rollout.
5. Speech thresholds in src/lib/voiceSafety.ts are provisional. An unambiguous direct normalized match or verified alias can save. For fuzzy matches require a lead of at least two distance units. A narrow missing-character case at 0.90 can save. Other qualifying matches at 0.75 or higher need confirmation within 15 seconds. These scores are heuristics. Review local accents before tuning. Some diagnostics and server errors still use English.
6. Test airplane mode, a weak connection that still reports online, lost responses, stale prices, changed quantities, sold-out products and a second-device edit. Verify queued entries survive reload and conflicts require review. Local browser storage is not an encrypted backup and can be evicted. Cross-tab retries can require reconciliation. Background sync with the app closed is unsupported.
7. Run a complete morning on a 2 GB Android device and Safari on iPhone. Check keyboard, safe areas, back, reload, direct links, long names, all languages, microphone restart and one-handed controls. Measure tap-to-feedback separately from save time, cached screen changes, scroll frames, heap, battery, live API count and transferred bytes. The requested under-100 ms feedback, under-500 ms cached navigation and full-session stability remain unverified.
8. Run fresh signup, verification, expired link, password reset, sign-out, interrupted membership lookup and session restoration through the actual deployed email flow. Compare the release on the staging Render runtime before production. Keep access to real billing disabled until the owner reconciles the pilot.
