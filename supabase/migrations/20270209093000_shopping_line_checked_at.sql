-- When a food was ticked on a shopping list, so that the kitchen can fill from the list.
--
-- What is at home is worked out from three facts: what the person saved, what they ticked on a list
-- since then, and what they ate since then (lib/shopping/at-home.ts). updated_at cannot say when a tick
-- was made: a note, a store, or clearing the list weeks later moves it, and a food that was eaten long
-- ago would come back.
--
--   * shopping_lines.checked_at: the time of the tick, null while the line is not ticked. A trigger sets
--     it, so no writer has to know about it. A tick that is taken off clears it, and a new one starts again.
--   * Lines that are ticked already stay null. Their first later change keeps the time of the change
--     before it. Until then the code reads updated_at, and leaves out what was cleared from a list.
--
-- Live-safe: one nullable column without a default (no table rewrite), and one row trigger that writes
-- the new row only. The code works before and after it, so it may reach production in either order.
-- Down: supabase/migrations/down/20270209093000_shopping_line_checked_at.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.shopping_lines add column if not exists checked_at timestamptz;
comment on column public.shopping_lines.checked_at is
  'When the line was ticked. Set by a trigger, null while it is not ticked.';

create or replace function public.shopping_line_checked_at() returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  if not new.checked then
    new.checked_at := null;
  elsif tg_op = 'INSERT' or not old.checked then
    new.checked_at := now();
  else
    new.checked_at := coalesce(old.checked_at, old.updated_at);
  end if;
  return new;
end $$;
comment on function public.shopping_line_checked_at() is 'Keeps shopping_lines.checked_at.';
revoke all on function public.shopping_line_checked_at() from public, anon, authenticated;

drop trigger if exists shopping_line_checked_at on public.shopping_lines;
create trigger shopping_line_checked_at before insert or update on public.shopping_lines
  for each row execute function public.shopping_line_checked_at();
