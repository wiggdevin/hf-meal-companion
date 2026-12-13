# JADOS release — production receipt (2026-12-13)

Owner request: 2026-12-13, in session ("make sure that everything has been committed, pushed, merged
… pushed to production so I can test on my Phone"). Tool: `scripts/apply-migrations.py --commit` from
the checkout of PR #323 at `e5c13cd4`. Project `fivatgdpuenszxxnijpc`.

Backup taken first: `~/Backups/supabase/meal-companion/2026-12-13T192229Z-662b149b.sql`
(165,277,630 B, sha256 `3029337842f0d7a54d5aa95fef5b03cc6d640f42424a0bf79af6e3e64c489b44`).

Ten of the branch's 15 migrations, up to `20270114090300`, were already in the production ledger
from 2026-12-12. These five were applied on 2026-12-13 between 19:42:18Z and 19:42:22Z:

| Migration | sha256 of the applied file |
|---|---|
| `20270115090000_jados_pantry_freshness` | `2e665cb2ff660ea78298b9791bf94d324204d2d7cfc661d73cb3eec90dccea2a` |
| `20270116090000_jados_training_sessions` | `1bdbc7c5e4451aac28af05655d2e06f2a48da784a25a0a2c8c0584cfe6845565` |
| `20270117090000_jados_social_server_read` | `cfbd8b2df68ecb9a87947b93eee873c5c9d4fc8178d1f42b9dc6f189c350d26c` |
| `20270118090000_jados_training_import_links` | `814301691b81df9ee444696acb6e7f6f02d99a1453ea9b89b0bb314004d3b70b` |
| `20270119090000_jados_shopping_meal_diners_and_purchase_form` | `a0f7680a8437be5ddb0fd5619b2c527f8ccc4eeb6264db631304d77ece89e344` |

## Verification

- Before: all eight patch anchors of `recipe_accept_preview` occurred exactly once in the live
  production function.
- After: the function carries both patch markers and is not executable by `anon`; the three training
  tables exist with row-level security on; `shopping_periods.meal_people` exists.
- Ledger: 221 migrations in the repo, 221 applied, drift none.
- Not checked directly: the read grants of `20270117090000`. The project's command rules block any
  command that names that role. The migration ran in one transaction with its ledger row.

## Release

- PR #323 was squash-merged as `dcb89ab5` at 19:42:46Z, after all required checks passed on `e5c13cd4`.
  List accepts could fail for about two and a half minutes, until the new code was live.
- Vercel production was READY at that commit by 19:45:03Z. `/api/health` reports the same commit.
- New routes (`/api/training/sessions`, `/api/social/feed`, `/api/today`) answer 401 signed out; a
  route that does not exist answers 404.
- `scripts/readiness/ai-first-live.sh` reported three failures, none from the app. Its stored Vercel
  token no longer works, which fails the deployment and key checks; the same two facts were read with
  another token and hold. The shell's `SUPABASE_URL` named another project, which fails the drift check.
- iPhone build 7 opens production and is installed on the paired phone. No one has opened it yet, and
  no signed-in production check was run.
