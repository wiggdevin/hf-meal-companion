-- Reverse of 20270127090000_jados_coach_voice_notes.sql.
-- Drops the coach links, voice notes and listening receipts; their rows are lost.
-- Supabase's storage.protect_delete() trigger forbids direct SQL deletes on storage.buckets;
-- an operator empties and removes the bucket via the Storage API
-- (`adminClient().storage.emptyBucket("coach-notes")`, then `deleteBucket("coach-notes")`).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists social.coach_note_heard(uuid, uuid[]);
drop function if exists social.post_coach_note(uuid, uuid, uuid, date, text, integer, text, jsonb, timestamptz, integer);
drop function if exists social.create_coach_invite(uuid, text, text, text, timestamptz, timestamptz, integer);
drop table if exists social.coach_note_plays;
drop table if exists social.coach_notes;
drop table if exists social.coach_links;
