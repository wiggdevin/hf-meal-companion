-- Reverse of 20270123090000_jados_activity_shares.sql. Deploy the code that no longer reads
-- activity shares first. Drops all share cards and their service_role-only RPCs. Copied routines
-- already saved in public.training_routines remain untouched.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists social.react_activity_share(uuid, uuid, text);
drop function if exists social.revoke_activity_share(uuid, uuid);
drop function if exists social.save_activity_share(uuid, uuid, uuid, text, uuid, text, jsonb);
drop table if exists social.activity_shares;
