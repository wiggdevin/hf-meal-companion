# Shared shopping lists and support inbox migrations: production receipt (2027-01-02)

Owner request: 2027-01-02, in session (land all 16 older open PRs in `hf-meal-companion`, applying eligible committed migrations first).
Rule: an agent applies a committed migration itself, with a backup, a dry run and a receipt (2026-10-08).
Tool: `SUPABASE_PROJECT_REF=fivatgdpuenszxxnijpc zsvault run --env SUPABASE_ACCESS_TOKEN=supabase_access_token -- python3 scripts/apply-migrations.py --commit`.

## Scope

Two open PRs carried new committed SQL migrations for production (`fivatgdpuenszxxnijpc`):

- `#985` (`05a5e9a4f`): shared shopping lists (`shopping_list_people`, `shopping_list_links`, `shopping_list_link`, `shopping_list_join`). The code can deploy before its migration because it falls back to personal lists until the tables exist.
- `#953` (`fcfa1f77e`): support message inbox and close flow (`support_message_log`, `feedback.closed_at`, `feedback.closed_by`, `support_close_message`, `_support_case_answered`, trigger `support_case_answered`). The migration must land before `#953` deploys because the nightly backup and inbox code expect `support_message_log`.

Both migrations were applied in sequence right after `#985` merged and before `#953` merged, following a full `pg_dump` backup.

## Backup, taken first with `scripts/backup.sh`

| File in `~/Backups/supabase/meal-companion/` | Bytes | sha256 |
|---|---|---|
| `2027-01-02T094534Z-cce92636.sql` (before both migrations) | 651,029,853 | `ec0ea2551f5aa68ca25054ef5d0fa12884e555469b951b1b56d96e87fd2ae2a5` |

## Applied

Applied to production (`fivatgdpuenszxxnijpc`) on 2027-01-02 UTC:

| Migration | PR | Commit | sha256 of the applied file |
|---|---|---|---|
| `20270210093000_shopping_list_people.sql` | #985 | `05a5e9a4f` | `e5b7f68d95375c3d929b58d35aeea9b1e2c2ddc562b9d3283c6f0b3a5ca33e55` |
| `20270222090000_support_inbox.sql` | #953 | `fcfa1f77e` | `30dadb3a8a9545f66ec38b574685c68811ef03b078bd870b542bcd614cc436b3` |

Undo: the matching file in `supabase/migrations/down/`:
- `supabase/migrations/down/20270210093000_shopping_list_people.down.sql` (guards against dropping tables if sharing rows exist)
- `supabase/migrations/down/20270222090000_support_inbox.down.sql` (guards against dropping audit rows; roll back `#953` support code before running the down migration)

## Verification

- Dry run on `#985` checkout (`05a5e9a4f`, 2027-01-02T09:46Z): pre-apply named only `20270210093000_shopping_list_people.sql`; post-apply returned `nothing to apply: 260 migrations, all recorded`.
- Dry run on `#953` branch (`feat/read-and-close-support-messages`, 2027-01-02T09:48Z) before merge: pre-apply named only `20270222090000_support_inbox.sql`.
- Dry run on `main` (`0a3b32363`, 2027-01-02T10:55Z): `nothing to apply: 261 migrations, all recorded`.
- Read back directly from production (`fivatgdpuenszxxnijpc`):
  - Tables `shopping_list_people`, `shopping_list_links`, and `support_message_log` exist with `rls: true` and `force_rls: true`.
  - Columns `feedback.closed_at` and `feedback.closed_by` exist.
  - Functions `shopping_list_link`, `shopping_list_join`, `support_close_message`, `_support_case_answered` and trigger `support_case_answered` exist.
  - `anon` and `authenticated` hold zero direct table grants (`service_role` only).
- `Migration drift` passed on `main` from `#953` (`fcfa1f77e`) onward (`repo: 261, database: 261`), including `#936`, `#938`, and `#941`.
- Not done at receipt write time: live interactive walkthrough of shared shopping links and `/support/review` (the latter remains gated behind `SUPPORT_REVIEWER_USER_IDS`).

## Owner note

- `#953` keeps `/support/review` returning `404` until `SUPPORT_REVIEWER_USER_IDS` is set in Vercel production environment variables by the owner.
