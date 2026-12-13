-- JADAS private storage bucket (`social-media`): `service_role` signed upload + signed download
-- URLs only, gated by adult verification in the route handlers. No public `storage.objects` policies.
--
-- Down: supabase/migrations/down/20270114090200_jadas_social_storage.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'social-media',
  'social-media',
  false,
  52428800,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm']
)
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
