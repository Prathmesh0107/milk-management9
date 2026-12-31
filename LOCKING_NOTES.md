# 008: delivery and billing lock
Run `supabase/migrations/008_delivery_billing_lock.sql` once, after 007 (staging first, after a backup). No frontend change.
It changes no data. `save_delivery` now locks the customer row before the bill check; the 007 function is kept, unchanged, as `save_delivery_locked` (not callable by clients).
Lock order: customer, then delivery / demo batch, then product. `remove_demo_data` follows it too.
Tests: `supabase/tests/bill_race.sh` (run by `npm run test:sql`).
