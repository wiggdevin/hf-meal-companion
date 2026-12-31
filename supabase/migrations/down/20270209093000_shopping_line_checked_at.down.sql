-- Reverse of 20270209093000_shopping_line_checked_at.sql. The code works without it. The times of the
-- ticks are dropped, and no line, tick or amount is lost.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop trigger if exists shopping_line_checked_at on public.shopping_lines;
drop function if exists public.shopping_line_checked_at();
alter table public.shopping_lines drop column if exists checked_at;
