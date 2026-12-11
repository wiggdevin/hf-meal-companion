# 06 — Safety and privacy

Applies to every area. Social (04) and public accolades (05, Phase 3) do not start until this file's
rules have tests.

## Data that is never public by default

Server-side strip list for every community payload:

- Body weight (start, current, goal), body fat, height, birth year or age, sex.
- Health conditions, allergens, Avoid list, gut check-ins.
- Calorie and macro targets, daily intake logs.
- Exact location (coordinates, street, ZIP+4). Store location is reduced to chain + city or metro.
- Raw receipt and fridge photos. Meal photos lose EXIF on the phone (`lib/media/resize.ts`).

Existing account tables keep their `auth.uid()` RLS unchanged. Social data lives in separate
opt-in tables (`community_profiles`, `community_posts`, `community_reactions`, `community_reports`,
`community_blocks`). Account deletion (`20261231230000_delete_account.sql`) must cascade to all of them.

## Eating-disorder safeguards

1. Opt in twice: Social is off by default; weight milestones are a second, separate switch;
   every post needs a manual publish.
2. Trend only, never a single weigh-in; none while the estimator is in `burn_in`.
3. Safe-pace block and BMI floor (A2). When blocked: a neutral private note, no share button, no scolding.
4. No body before/after photos.
5. Non-weight milestones have equal prominence and never reset.
6. Viewers can hide all weight content (A8). Reported pro-ED content is hidden for the reporter
   at once and quarantined after a low report count.
7. A neutral support link (for example NEDA in the US, or the local equivalent) appears on such
   reports and on blocked posts. No lecture.

The thresholds (safe pace, report count) need a short review against published guidance before
Phase 2 ships A2. Record it in `docs/research/<date>-accolades-ed-safety.md`.

## Age

Social, community feed and weight milestones are 18+ only. Use the stored birth year
(`isMinorOn` in `lib/profile/derive.ts`) plus an explicit 18+ statement. A missing birth year means
no access. The private planner keeps working for everyone.

## Moderation

- Before publish: text check (harassment, pro-ED terms, cure claims, phone numbers, addresses)
  and image check (non-food, NSFW, body-checking). Jev or a model may screen content here, but
  never decides allergen or diet safety.
- Allergen honesty: free-text claims are ignored; each viewer's deterministic check decides.
- Report reasons: unsafe eating content, wrong allergen or nutrition claim, fake price or spam,
  harassment or bad photo, copyright.
- Block hides both ways at once.
- Admin queue (service role, audit-logged): approve, remove with reason, limit, suspend social.
  Suspension never locks a person out of their private data.
- No DMs and no free-text comments at launch.

## Cross-account writes

The household list (S10) is the first feature where one account writes rows another account reads.
It needs its own RLS design and a `security-review` pass before build.
