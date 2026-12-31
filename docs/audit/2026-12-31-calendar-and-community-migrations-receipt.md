# Calendar and community migrations: production receipt (2026-12-31)

Owner request: 2026-12-31, in session (land the open PRs as soon as possible, without colliding with anyone).
Follows `docs/audit/2026-12-31-seven-late-migrations-receipt.md` of the same day.
Rule: an agent applies a committed migration itself, with a backup, a dry run and a receipt (2026-10-08).
Tool: `SUPABASE_PROJECT_REF=fivatgdpuenszxxnijpc python3 scripts/apply-migrations.py --commit`.

## Backups, taken first with `scripts/backup.sh`

| File in `~/Backups/supabase/meal-companion/` | Bytes | sha256 |
|---|---|---|
| `2026-12-31T190750Z-28e6ebca.sql` (before the calendar) | 650,687,147 | `a23693ee780e554935e25302562be3f7713e55f2e12823259f08edffb38db064` |
| `2026-12-31T192002Z-dde394ed.sql` (before the community three) | 650,691,020 | `65cc22b77359c33f2b9b0f0daf6a46594c869bc46258eb12d679bcf561d51da9` |

## Applied

| Migration | PR | Applied (UTC) | sha256 of the applied file |
|---|---|---|---|
| `20270225090000_calendar_feeds` | #965 | 19:10:21 to 19:10:22 | `0e5e3aebd50622f5fb8d74388c89d406d42d046ad25ef07c023f249ae2bcc3f3` |
| `20270209090000_social_post_workouts` | #912 | 19:30:45 to 19:30:47 | `94817379f6e8f0b382714ad42c7c68662b4fb0467eb3468f81b3e0cbab7f9ced` |
| `20270210090000_social_report_texts` | #913, also in #917 | 19:30:45 to 19:30:47 | `d9f7662d45a1d5736a0ab62a5428ad2405f45a70ad93bc6979bc4a89822fb1bd` |
| `20270211090000_social_report_club_plans` | #917 | 19:30:45 to 19:30:47 | `74fef5e44e39ed71baf3985a592985b7d1e729f5429fe1782084cb910698d611` |

Undo: the file with the same name in `supabase/migrations/down/`.

## Verification

- Calendar: the dry run before named exactly this file. The dry run after: `nothing to apply: 254 migrations, all recorded`.
  Read back from production: row security is on, `anon` and `authenticated` cannot read the table, `service_role` can.
  #965 merged within a minute, and `Migration drift` passed on `e0069440`.
- Community: the dry run before named exactly the three files. The dry run after: `nothing to apply: 257 migrations, all recorded`.
  Read back from production: `social.posts.workout` and `social.club_events.is_active` exist, reports accept `event` and
  `challenge`, and `social.report_texts` has forced row security, closed to `authenticated` and open to `service_role`.
- Not done: nobody tried the calendar, a shared workout or a report in the live app after the change.

## What went wrong

#912 merged one minute after its migration. #917 did not: it carries the original commits of #912, so the squashed #912
made it conflict in `docs/code-map.md`. Until #917 lands, production has two migrations that `main` does not know, and
`Migration drift` is red on `main` (first on `fd932431`). Both only add, so the live app is not affected.

For a stack of PRs, apply only the migration of the PR that lands next. Join the following PR with `main` and wait for
its CI before its own migration goes in.
