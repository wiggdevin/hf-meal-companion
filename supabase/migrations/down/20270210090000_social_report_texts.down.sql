-- Down for 20270210090000_social_report_texts.sql: the kept texts are lost. The reports stay.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists social.report_texts;
