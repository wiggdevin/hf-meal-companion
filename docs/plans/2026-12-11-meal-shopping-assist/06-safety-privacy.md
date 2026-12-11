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

Stripping fields is not enough: a photo or a receipt-derived price can still identify a person.
Every public payload is built from an **allowlist** of fields (never a strip of a private row),
the author previews it, and can withdraw and delete it later. Crowd prices need at least 3
distinct contributors.

Existing account tables keep their `auth.uid()` RLS unchanged. Social data lives in separate
opt-in tables (`community_profiles`, `community_posts`, `community_reactions`, `community_reports`,
`community_blocks`). Account deletion (`20261231230000_delete_account.sql`) must cascade to all of them.

## Eating-disorder safeguards

1. Opt in twice: Social is off by default; weight milestones are a second, separate switch;
   every post needs a manual publish.
2. Any rate hold (`RATE_HOLDS` in `lib/profile/rate-eligibility.ts`, including `eating_disorder`)
   turns weight milestones off and hides the switch. Non-weight milestones stay.
3. Trend only, never a single weigh-in; none before the exp-3 trend reaches `provisional`.
4. Safe-pace block (the lower of 1 %/week and 0.9 kg/week) and BMI floor (A2). When blocked: a
   neutral private note, no share button, no scolding.
5. No body before/after photos.
6. Non-weight milestones have equal prominence and never reset.
7. Viewers can hide all weight content (A8). Reported pro-ED content is hidden for the reporter
   at once and quarantined after a low report count.
8. A neutral support link (for example NEDA in the US, or the local equivalent) appears on such
   reports and on blocked posts. No lecture.

The thresholds (safe pace, report count) need a short review against published guidance before
Phase 2 ships A2. Record it in `docs/research/<date>-accolades-ed-safety.md`.

## Age

Social, community feed and weight milestones are 18+ only. Use `isMinorOn` (exported from
`lib/profile/rate-eligibility.ts`) **and** the minor profile, as `eligibleSettings` in
`lib/profile/derive.ts` does, plus an explicit 18+ statement. A birth year alone can misclassify
someone in the year they turn 18, so the gate takes the stricter answer. A missing birth year means
no access. The check runs on the server for every read and write of community and accolade data,
not only at onboarding. Private planning keeps today's rules (a minor gets no derived targets).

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

## Food-rule freshness

A `RuleMark` is a display, not an admission. Every recommendation, swap, remix and import follows
AGENTS.md: D4 admission under the current `{ rulesVersion, evidenceVersion }`; a failed rule, Avoid or
evidence read admits nothing. Tests cover changed rules, stale evidence and failed reads, not only
500 random profiles.

## Receipts

Receipt photos need explicit consent at first use, an approved AI data purpose, and removal of card
digits and loyalty numbers before anything is stored. Deletion on commit is the main path; today's
daily media sweep lets an abandoned upload live about 48 h, so the plan says 48 h, not 24 h, unless
the sweep becomes hourly. Tests cover failed extraction and abandoned drafts.

## Cross-account writes

The household list (S10) is the first feature where one account writes rows another account reads.
It changes the isolation contract (F-044 RLS on `auth.uid()`, F-048 cross-user denial tests).
`ShoppingPeriod.people` is a serving multiplier, not membership. Build needs an owner decision
(Q7), a membership table with invite, consent and revocation, cross-account denial tests and a
`security-review` pass.

## Moderation ownership

Phase 3 cannot start until someone is named to run the report queue, handle escalations and pay for
the work (Q9).
