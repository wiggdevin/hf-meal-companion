-- Reverse of 20270113090100_health_ingest_v2.sql. Deploy the code that no longer calls
-- health_ingest_record_v2 first. No data changes.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.health_ingest_record_v2(uuid, uuid, bytea, jsonb, jsonb, jsonb);
drop index if exists public.health_samples_vendor_delete_idx;
