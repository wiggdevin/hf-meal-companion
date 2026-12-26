-- Reverse of 20270201090600_support_replies.sql. The code without `support_replies` in its backup list
-- (lib/server/backup-tables.ts) has to be live first, or the nightly backup fails. Refuses while a reply
-- is recorded, because it is the only proof of what was sent, unless `app.allow_down_data_loss = 'on'`.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
begin
  if to_regclass('public.support_replies') is null then return; end if;
  -- Locked before the check, so no row can land between the check and the drop.
  lock table public.support_replies in access exclusive mode;
  if exists (select 1 from public.support_replies)
     and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
    raise exception 'support_replies holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it';
  end if;
end $guard$;

drop function if exists public.support_end_replies();
drop function if exists public.support_settle_reply(uuid, integer, text, text, text);
drop function if exists public.support_claim_reply(uuid, integer, text, text, text, integer);
drop table if exists public.support_replies;
