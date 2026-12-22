-- Reverses 20270126090000. Not in a transaction. The daily read gets slow again; no data changes.
drop index concurrently if exists public.health_samples_user_start;
