# JADOS batch 8 and the refund requests migration: production receipt (2026-12-29)

Owner request: 2026-12-29, in session (tidy the project, merge what is open, build the missing features, one hour).
Rule: an agent applies a committed migration itself, with a backup, a dry run and a receipt (2026-10-08).
Tool: `SUPABASE_PROJECT_REF=fivatgdpuenszxxnijpc python3 scripts/apply-migrations.py --commit`.

Backup taken first via `scripts/backup.sh`:
`~/Backups/supabase/meal-companion/2026-12-30T032837Z-404324ba.sql`
(650,490,143 B, sha256 `43fa4c5ae464938a67d27b8d9406f30f230a40896bb5b17b2547b11960ad48ed`).

| Migration | Applied (UTC) | sha256 of the applied file |
|---|---|---|
| `20270204090000_refund_requests` | 2026-12-30 04:05:30 to 04:05:32 | `2dcee3a923b6af605a2fbb6d4843c41f86f4fe679dd68ea31abb7a5263cbbc81` |

It was applied before its code (#865) merged. It only adds: one table and three `service_role` functions.
Nothing reads them until #865 is live, and the button stays hidden until `REFUND_REQUEST_DAYS` is set.
Undo: `supabase/migrations/down/20270204090000_refund_requests.down.sql`.

## Verification

- The dry run before named exactly this migration. The dry run after: `nothing to apply: 245 migrations, all recorded`.
- CI Integration on the joined branch: 3,233 passed, 1 failed. The failure was a list in `tests/membership/tables.test.ts`
  that did not yet name the three new functions. It showed them closed to `anon` and `authenticated`. The list is fixed in #865.
- After #866, #867 and #868 merged, `main` differed from the tested joined branch only by the files of #865 and #870.
- A browser walk on a local stack with the 24 pilot recipes: recipe to shopping list, servings in Cook, and What's coming on Week.

## Merged

| PR | Commit | Scope |
|---|---|---|
| `#866` | `98ac9c06` | Food rule gaps, the coach's next step, account fixes |
| `#867` | `90a8bdd9` | Shopping, logging, community and training fixes |
| `#868` | `13103219` | F-165 recipe to shopping list, F-166 servings in Cook, F-167 What's coming on Week |

#865 (refund requests) was still in CI when this was written.
