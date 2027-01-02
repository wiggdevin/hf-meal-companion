-- Refuse rollback if readings use the new types. Leave all history intact.
set local lock_timeout = '3s';
set local statement_timeout = '30s';
alter table public.health_samples
  drop constraint health_samples_type_ck,
  add constraint health_samples_type_ck check (type in (
    'body_mass','step_count','active_energy','basal_energy','sleep_asleep','sleep_in_bed',
    'resting_heart_rate','hrv_sdnn','readiness_score'
  ));
