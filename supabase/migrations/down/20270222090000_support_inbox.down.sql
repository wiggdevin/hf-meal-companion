-- Reverse of 20270222090000_support_inbox.sql. The code without `support_message_log` in its backup list
-- (lib/server/backup-tables.ts) has to be live first, or the nightly backup fails. The messages and their
-- cases stay. Refuses while the log holds a row, because who read a message cannot be worked out again,
-- unless `app.allow_down_data_loss = 'on'`.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- One block, so the check and the drops hold together also when this runs outside a transaction.
do $down$
begin
  -- With forced RLS a count can be zero although there are rows. Off, such a read is an error instead.
  set local row_security = off;
  if to_regclass('public.support_message_log') is not null then
    -- Locked before the check, so no row can land between the check and the drop.
    lock table public.support_message_log in access exclusive mode;
    if exists (select 1 from public.support_message_log)
       and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception 'support_message_log holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it';
    end if;
  end if;
  drop function if exists public.support_close_message(uuid, uuid, boolean);
  drop trigger if exists support_case_answered on public.support_cases;
  drop function if exists public._support_case_answered();
  drop table if exists public.support_message_log;
  alter table public.feedback drop column if exists closed_by, drop column if exists closed_at;
end $down$;
