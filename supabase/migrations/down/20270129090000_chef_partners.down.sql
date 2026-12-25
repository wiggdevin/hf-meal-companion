-- Reverse of 20270129090000_chef_partners.sql. Switch CHEF_PARTNERS_ENABLED off and deploy the code without
-- it first. Dropping the tables loses every application, check, report and event; export them first.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists social.chef_partner_report(uuid, uuid, text, text);
drop function if exists social.chef_partner_contact(uuid, uuid, text[]);
drop function if exists social.chef_partner_review(uuid, uuid, integer, text, jsonb);
drop function if exists social.chef_partner_release(uuid, uuid);
drop function if exists social.chef_partner_away(uuid, boolean);
drop function if exists social.chef_partner_save(uuid, integer, jsonb, jsonb, jsonb, text, boolean);
drop function if exists social.chef_partners_to_review(uuid, text[], integer, uuid);
drop function if exists social.chef_partner_mine(uuid, text[]);
drop function if exists social.chef_partners_list(uuid, text[], integer);
drop function if exists social.chef_partner_row(social.chef_partners, text[]);
drop function if exists social.chef_partner_listed(social.chef_partners, text[]);
drop function if exists social.chef_partner_missing(uuid, text, text, text);
drop function if exists social.chef_partner_fits(social.chef_partner_checks, text, text);
drop function if exists social.chef_partner_needs(text);
drop table if exists social.chef_reports;
drop table if exists social.chef_leads;
drop table if exists social.chef_partner_events;
drop table if exists social.chef_partner_checks;
drop table if exists social.chef_partners;
