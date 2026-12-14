-- Only the isolated launcher runs this seed. Sign into the demo once, then rerun start.
-- This source has no ingest credential. It represents the demo account's synthetic Apple workouts.
insert into public.health_sources (user_id, kind, device_label)
select u.id, 'apple_healthkit', 'Craft sample watch'
from auth.users u
where u.email = 'craft-lift@example.test'
  and not exists (
    select 1 from public.health_sources s where s.user_id = u.id
      and s.kind = 'apple_healthkit' and s.revoked_at is null
  );
