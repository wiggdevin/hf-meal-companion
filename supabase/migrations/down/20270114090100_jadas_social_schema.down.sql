-- Reverse of 20270114090100_jadas_social_schema.sql. Deploy the code that no longer reads or
-- writes `social.*` first. Drops every social profile, post, comment, message and audit row.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop schema if exists social cascade;
