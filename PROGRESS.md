# Upgrade work log · 30 December 2026

Input is the LightweightVoice archive. Keep 001–010 byte-identical. Preserve actual and fixed bills, paise rounding, dated price locks, worker routes, demo boundaries, manual WhatsApp, three languages, hash routing and password recovery.

| Gate | Work | Evidence required |
|---|---|---|
| Baseline | Inventory source, docs, tests and schema | Node 24.24.0, 134 logic + 98 UI pass. Typecheck and build pass, entry JS 719.82 kB / 203.52 gzip. Local PostgreSQL 17.12 shim through 010 passed including races. |
| 1 | Plan periods, snapshot billing, atomic stops, inventory and corrections | Regression amounts, stock race, approval, retry and eligibility tests |
| 2 | Targeted responses, route rendering, totals and loading | Route size benchmarks and query plans |
| 3 | Voice matching, clarification, feedback, diagnostics | Multilingual positive and negative transcripts, duplicate and partial-stop tests |
| 4 | Offline outbox, role and membership boundaries | Retry/conflict tests and database role checks |
| 5 | Forecast, vacations, closing, route order, exports and reminders | Reconcile synthetic business fixtures |
| 6 | Mobile usability | Viewport and interaction checks |
| 7–8 | Verify and package | Rerun suites, recovery notes, file inventory and deployment guide |

## 1 · Integrity

011 and 012 follow 010. Run supabase/checks/before_011.sql privately first. An overlap or duplicate stops installation. No existing negotiated prices or volumes are rewritten. Stock is optional for a product/day with no allocation unless require_stock is enabled. A dedicated worker row takes priority, other sales draw from shared stock. Approval is for that allocation and day and requires owner notes. 010 already registers a plan and stop atomically. The generator now repairs missing lines and reassigns pending stops. Editing a delivered stop preserves prices. The UI explicitly confirms a one-time product substitution. Product size changes require adding a separate product.

New shim suite passed including the two-worker last packet race. 134 logic and 101 UI checks passed with updated route fixtures and the new generator contract. Production build passed. No hosted migration or device test. Owner must verify legacy sizes copied by 009 and approve conflict resolution. Older clients must be retired during rollout.

## 2 · Route reads

013 adds outstanding balance aggregation, unreversed receipts and indexes. Server rows now update individual cards and totals. Larger routes render a variable-height window and debounce search. A 20-second change poll and periodic reconciliation cover other devices. The build passed with a 580.64 kB entry chunk and a separate delivery chunk. All 134 logic and 101 UI tests and the new SQL suite passed. A simulated 2,000-customer Chromium run went from 8 requests / 1,611,566 bytes to 1 / 517 bytes on save, 3,217 to 123 ms. These are fixture payloads. Local 2,000-stop generation took 252 ms and retry wrote zero items. See the final verification notes for the current build.

## 3 · Voice

014 adds business-scoped owner-confirmed spellings and voice directory checks. Review variants from the customer profile. When a new customer makes a variant ambiguous, matching blocks it. Confirmation expires in 15 seconds and rechecks the name, recorded version and quote. Spoken output is opt-in and suspends input. Diagnostics show the selected recognizer locale, not a guessed detected language. The browser may process voice on a provider's servers and require internet. No raw audio is retained by Milk Manager. Use Test mic before live mode. Multiple products require explicit manual review.

151 logic and 103 UI passed including simulated speech events. Build and local database tests passed. Stage 2's static balance assertion initially looked for the old client query. It now checks the RPC and SQL predicates, and the checkpoint passed its 134-test rerun. No transcription accuracy is inferred from text tests.

## 4 · Offline and permissions

015 maps managers to the existing admin role. It defaults to products and finance. The owner may grant additional permissions. Worker reads require assignment or an unassigned stop. The selected business scopes reports and stock. An account with multiple memberships must choose one. The shell and a stripped copy of today's route can reload offline for a valid, recently verified session. Manual pending delivery and skip requests use a browser outbox partitioned by account and business. Review conflicting entries. Sync runs when Deliveries opens and reconnects. Voice, edits and financial administration require connectivity. Pending operations survive logout to avoid losing work and are only displayed for the original account and business. Use a trusted phone.

Local PostgreSQL authenticated-role checks passed including two businesses, owner, admin and worker, price-change rejection during sync and a move. 152 logic, 103 component and two separate membership tests passed. A mocked production Chromium run recorded no write during offline entry, preserved a pending job across offline reload and sent one request on reconnection. No live provider tests.

## 5 · Daily operations

016 adds current-day closing and next-day estimates, reminders and correction reasons. Reports includes date selection, owner CSV and print. The customer profile controls route number, vacation dates, one-time stops and confirmed aliases. Use Deliver to override quantity for one day, Schedule for future plan changes. The single vacation interval resumes the day after the final day away. Fixed bills keep the agreed monthly fee. Reminder history records openings only. CSV fields are quoted and formula-like strings are escaped. Postgres checks passed for synthetic forecast, closing, vacation and history. 153 logic and 105 UI tests and production build passed.

## 6 · Mobile

Delivery and skip targets are larger. Worker, area and address filters use the full route. Failed code loads offer a reload path. Stock settings include strict missing-stock validation, and staff with explicit approval rights can record an overdraw reason. Offline writes patch the changed stop rather than serializing the entire route on each delivery. 153 logic and 105 UI checks and build passed. Chromium delivery layout fit 320, 360, 375, 390, 412, 768 and 1440 px. Fifty scroll jumps and 30 saves on a 2,000-person mock route retained 60 packets, 30 L and ₹2,460 after offline reload. Listeners held at 213 across the last three samples. Heap rose from 5.85 to 7.30 MB, so this short run cannot establish all-morning stability.

## 7 · Regression checks and assignment corrections

Final build and type check passed. All 155 logic checks and 105 UI tests passed. Added 60 generated registrations, duplicate names with exact area, conservative fuzzy first names, confirmation guidance, stricter saved-result handling, interrupted generation, sale cancellation and unreasoned approval tests. The English shared-name hint again says “full customer name” after a failed UI assertion. Source formatting was normalized for the larger new modules. Migration 017 closes a gap between changing the customer assignment and updating the worker on an existing stop. Read, repeat, edit and undo were checked with a stale worker in the local shim. The full 001–017 local runner passed, including the two-worker race. A separate dirty 010 database with two overlapping plans and two pooled stock rows blocked 011 without losing either pair. Final performance numbers are in VERIFICATION.md in the Stage 8 package. No real data was used.

## 8 · Handover

The final candidate is schema 017. DEPLOYMENT.md covers backup, migration sequence, configuration, recovery and phone operation. VERIFICATION.md records baseline, local evidence, reproducible commands, known limitations and the outstanding field checklist. The new read-only reconciliation script executed on both sides of the local upgrade. The full local database suite passed again. No live environment was modified. Continue with a private staging restore and the sign-off checklist. Do not restart development from an earlier checkpoint.
