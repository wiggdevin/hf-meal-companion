# Seven late migrations, the awards migration and the landing round: production receipt (2026-12-31)

Owner request: 2026-12-31, in session (land the open PRs as soon as possible, without colliding with anyone).
Rule: an agent applies a committed migration itself, with a backup, a dry run and a receipt (2026-10-08).
Tool: `SUPABASE_PROJECT_REF=fivatgdpuenszxxnijpc python3 scripts/apply-migrations.py --commit`.

## What was wrong

Five PRs merged before their migrations were in production: #873, #875, #932, #934 and #905 (#873 and #905 have
two files each). The `Migration drift` check on `main` last passed at 05:27 UTC and then failed until 18:30 UTC.
For that time the live code expected tables, columns and functions that production did not have.

## Backups, taken first with `scripts/backup.sh`

| File in `~/Backups/supabase/meal-companion/` | Bytes | sha256 |
|---|---|---|
| `2026-12-31T182855Z-a9428ad1.sql` (before the seven) | 650,608,329 | `19a42e8ff68a04ac4cbcde8c34fe22d28a06fa0378c303cb7db74b1c4bf5f67b` |
| `2026-12-31T183557Z-c0c1a677.sql` (before the awards) | 650,667,891 | `a9064517f0dff62e40dc326b5b752464fc750b0faf438111a0cde214b869d7d8` |

## Applied

The first seven ran from `main` at `99122ff0`, 18:29:58 to 18:30:01 UTC. The last ran from the head of #950
(`a7c7a4e5`), 18:37:16 to 18:37:17 UTC, one minute before #950 merged.

| Migration | PR | sha256 of the applied file |
|---|---|---|
| `20270205090000_shopping_receipts` | #873 | `369b9742f3c459a919330066a5e9d7428dc8e304d62028e13c35dd7743169251` |
| `20270205090100_ops_metrics_receipts` | #873 | `4d337a63950d84cd2e3a0d712d93a2bf5e7552618ce6965e81bc606660860eba` |
| `20270206090000_shopping_shared_prices` | #875 | `5fac09a195c0d35089f4f219d84a2796e0250df110a348b42640aed1a05b19fa` |
| `20270207090000_social_challenge_counts` | #905 | `6417d3927e28b8c924183f8d0280da8fdecc10ac64a1aedfe61a24affaa1a3f8` |
| `20270208090000_social_club_events` | #905 | `f1824dad8a04bc4a88bb2b44f6e2266ff68ef0d165529e3312bc84330a1f2844` |
| `20270209093000_shopping_line_checked_at` | #932 | `f704263d40f8e3f1e5d663f7a4e632fa69332cd554d29f7012f65cfdf770dc31` |
| `20270220090000_diet_choice_rules` | #934 | `6af56af2c870ba750449e5ecaae56777d88388543c5d3665ee280318eccb7bc5` |
| `20270221090000_care_training_awards` | #950 | `9c5452f41f56cbf2bc141753e5479dfa0960dcc433196951d6398a45462eb107` |

Undo: the file with the same name in `supabase/migrations/down/`.

## Verification

- The dry run before named exactly the seven files. The dry run after: `nothing to apply: 252 migrations, all recorded`.
  Before the awards migration, the dry run named only that one.
- Read back from production: the tables, columns, functions and trigger exist, row security is forced, `authenticated`
  cannot read the club tables or run their functions, and `service_role` can.
- `Migration drift` passed on `99122ff0`, on `752e7cc4` (after #950) and on `2f5dfedf`.
- Not done: nobody walked through the club, receipt or kitchen screens in the live app after the change.

## So that it does not happen again

`AGENTS.md` now says that a PR that needs a migration first stays a draft with the label `no-autopickup`. The
auto-merger skips drafts and that label, but not a first line that says "Needs migration". Which of the five it
merged, and which a session merged by hand, was not checked.
