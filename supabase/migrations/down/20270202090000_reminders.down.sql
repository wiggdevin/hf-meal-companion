-- Reverse of 20270202090000_reminders.sql. Deploy the code that no longer reads or writes these first.
-- Every reminder goes, and every phone has to be turned on again.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.notification_device_save(uuid, text, text, text, boolean);
drop function if exists public.reminders_claim(integer);
drop function if exists public.reminder_comes_again(time, smallint[], text);
drop function if exists public.reminder_set(uuid, uuid, text, time, date, smallint[], text);
drop function if exists public.reminder_next_at(time, date, smallint[], text, timestamptz);
drop table if exists public.notification_devices;
drop table if exists public.reminders;
