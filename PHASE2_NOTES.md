# Phase 2: applying it
1. Back up the Supabase database. Try 006 on a staging copy first.
2. Pick a quiet time. Run `supabase/migrations/006_delivery_workflow.sql` once in the SQL Editor (it is one transaction).
3. Deploy the new frontend straight away. The old screen cannot mark deliveries after 006, and the new one needs 006.
4. Ask everyone to reload the app.
