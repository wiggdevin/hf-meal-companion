# JADOS Craft graduation — production receipt (2026-12-15)

Owner request: 2026-12-15, in session (approved graduating `feat/craft-spine` via PR #334, applying
migrations `20270120`–`20270123`, merging to `main`, and verifying live production). Tool:
`SUPABASE_PROJECT_REF=fivatgdpuenszxxnijpc python3 scripts/apply-migrations.py --commit` from the
checkout of PR #334 at `10d92e63`. Project `fivatgdpuenszxxnijpc`.

Backup taken first via `scripts/backup.sh`:
`~/Backups/supabase/meal-companion/2026-12-16T050042Z-2acd805c.sql`
(413,183,573 B, sha256 `ca0467f6a3e36538260180ab0e67efb4af741279ce06d5eb4b68f72beb4674ec`).

All four migrations were applied in sequence on 2026-12-16 between 05:01:45Z and 05:01:48Z:

| Migration | sha256 of the applied file |
|---|---|
| `20270120090000_jados_training_routines` | `2a5c4713c0894a6ccd169fa4b8d5ef03415398381d12ec29928e0ec4a00ee5e8` |
| `20270121090000_jados_training_rides` | `b5c3ba560e7ebaf315f7dd0f104da0bf9e9a1efa1e9bdbae0d120e487a348985` |
| `20270122090000_jados_workout_tracks` | `fa2c91baa774e4546c38ff95273943a626a6f9b661544cc2571129c6e681a47a` |
| `20270123090000_jados_activity_shares` | `c73dc0c7925664a0cb08d9b6fe289ca70b6e9c8e7f4bec62bb12fe66b9742b78` |

## Verification

- Dry-run before apply named exactly these four migrations.
- Post-apply dry-run: `nothing to apply: 225 migrations, all recorded`.
- GitHub Actions `Migration drift` check on `main` (`bdac54ca`): `completed success`.
- Pre-merge local Postgres (`mc-care-test`) check on `10d92e63`: all four migrations verified
  reverse `down` -> `up` -> idempotent re-run `up` -> reverse `down` -> final `up`, 73/73 test
  files (1,763/1,763 tests) passed, `pnpm lint` + `tsc --noEmit` + `pnpm build` clean, bundle
  budget green (`/` 975.1 KB <= 980 KB; total chunks 1,438.4 KB <= 1,515 KB).

## Release

- PR #334 (`feat/jados-train-hub-integration`, superseding Draft PRs #329–#333) passed 10/10
  required GitHub Actions & Vercel checks and was squash-merged to `main` as `bdac54ca`.
- Superseded Draft PRs #329, #330, #331, #332, and #333 were closed cleanly.
- Vercel production (`https://hf-mc-3320b3f7.vercel.app`) went READY on `bdac54caf425790c4431c024cb31d487bcf75961`;
  `GET /api/health` returns `{"ok":true,"db":"ok","version":"bdac54caf425790c4431c024cb31d487bcf75961"}`.
- All five new production API routes (`/api/training/day?date=2026-12-15`, `/api/training/routines`,
  `/api/training/tracks`, `/api/training/shares`, `/api/nutrition/review`) answer `401` signed out;
  `/api/does-not-exist-check` answers `404`.
- Not yet run: signed-in production smoke test and physical-device iPhone checks (`apple/CraftRoutes`
  GPS remains a separate Master Plan `05b` gate).
