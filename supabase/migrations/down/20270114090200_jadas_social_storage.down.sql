-- Reverse of 20270114090200_jadas_social_storage.sql.
-- No storage.objects policies were added (bucket is service_role signed-URL only).
-- Supabase's storage.protect_delete() trigger forbids direct SQL deletes on storage.buckets;
-- an operator removes the empty bucket via the Storage API (`adminClient().storage.deleteBucket("social-media")`).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

select 1;
