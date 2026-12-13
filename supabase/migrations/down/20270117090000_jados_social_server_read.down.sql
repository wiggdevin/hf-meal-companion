-- Reverse of 20270117090000_jados_social_server_read.sql. Deliberately does nothing: the up file
-- cannot tell a grant it added from one the hosted project already gave, and revoking a grant that
-- was there before would empty the community and stop account deletion.
select 1;
