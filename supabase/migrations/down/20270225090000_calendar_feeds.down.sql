-- Reverse of 20270225090000_calendar_feeds.sql. Every calendar address stops working, and each person makes a new one.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.calendar_feeds;
