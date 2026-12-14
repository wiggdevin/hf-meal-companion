-- Only the isolated launcher runs this seed. Never re-enable an opted-out demo profile.
-- Leave the owner setup flow intact. The two test observers can open Train immediately.
insert into public.user_settings (user_id, first_opened_at, onboarded_at)
select id, now(), now() from auth.users
where email in ('craft-viewer@example.test', 'craft-outsider@example.test')
on conflict (user_id) do nothing;

insert into public.social_accounts (user_id, adult_verified, adult_birth_date, tribe, social_opted_in)
select id, true, date '1990-01-01', 'sweet', true from auth.users
where email in ('craft-lift@example.test', 'craft-viewer@example.test', 'craft-outsider@example.test')
on conflict (user_id) do nothing;

insert into social.profiles (public_profile_id, user_id, handle, display_name, is_adult, is_active)
select a.public_profile_id, a.user_id, d.handle, d.handle, true, true
from (values ('craft-lift@example.test', 'craft_owner'), ('craft-viewer@example.test', 'craft_viewer'),
             ('craft-outsider@example.test', 'craft_outside')) d(email, handle)
join auth.users u on u.email = d.email
join public.social_accounts a on a.user_id = u.id
where a.social_opted_in and a.adult_verified
on conflict (user_id) do nothing;

-- This source has no ingest credential. It represents the demo account's synthetic Apple workouts.
insert into public.health_sources (user_id, kind, device_label)
select u.id, 'apple_healthkit', 'Craft sample watch'
from auth.users u
where u.email = 'craft-lift@example.test'
  and not exists (
    select 1 from public.health_sources s where s.user_id = u.id
      and s.kind = 'apple_healthkit' and s.revoked_at is null
  );
