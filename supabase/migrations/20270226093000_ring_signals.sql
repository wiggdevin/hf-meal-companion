-- Extend only the permitted measurements. The owner and active source checks,
-- correction key, write RPC and user-scoped reads are unchanged.
-- Deploy before the writer. Legacy readers ignore the additional types.
set local lock_timeout = '3s';
set local statement_timeout = '30s';
alter table public.health_samples
  drop constraint health_samples_type_ck,
  add constraint health_samples_type_ck check (type in (
    'body_mass','step_count','active_energy','basal_energy','sleep_asleep','sleep_in_bed',
    'resting_heart_rate','hrv_sdnn','readiness_score',
    'sleep_deep','sleep_rem','sleep_light','sleep_awake','sleep_efficiency','sleep_score','activity_score',
    'temperature_deviation','spo2_average','breathing_rate','stress_high','recovery_high',
    'stress_summary','resilience_level','workout_duration','workout_count','workout_calories'
  )) not valid;
-- All existing rows passed the old, narrower check. New writes are checked immediately.
