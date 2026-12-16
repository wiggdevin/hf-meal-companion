# JADOS Wave 1 full build & Loop Library sweep — production receipt (2026-12-16)

Owner request: 2026-12-16, in session (approved landing all green PRs, deploying to production via `main`, pushing the updated iOS build to Devin's paired iPhone, keeping the repository tidy, and running six highest-leverage Loop Library loops). Tool: `SUPABASE_PROJECT_REF=fivatgdpuenszxxnijpc python3 scripts/apply-migrations.py --commit`. Project `fivatgdpuenszxxnijpc`.

Backup taken first via `scripts/backup.sh`:
`~/Backups/supabase/meal-companion/2026-12-16T194604Z-d1c75cab.sql`
(445,262,498 B, sha256 `efa9f42b7a8ed50698c574d6a388f5a8c973f284198c1f7f79276ffda09a4dbd`).

Both new migrations were applied in sequence on 2026-12-16 between 19:47:06Z and 19:47:08Z prior to merging PR #342:

| Migration | sha256 of the applied file |
|---|---|
| `20270124090000_jados_shopping_modes_and_areas` | `4a7dc306aa46bb62970c118cea02ebf51acdfbe2a99b73b3eabeeaf9a63d4024` |
| `20270125090000_jados_community_clubs_and_moderation` | `60c19c9c3530d58cbffd42dbff90346d5fd237764a48ff52f12be412cdc353c0` |

## Verification

- Pre-apply dry-run named exactly these two migrations; post-apply dry-run: `nothing to apply: 227 migrations, all recorded`.
- GitHub Actions `Migration drift` check on `main` (`e01e7e6b`): `completed/success`.
- Pre-merge local Postgres (`mc-care-test`, `127.0.0.1:56322`) verified reverse `down` -> `up` -> idempotent re-run `up` -> `down` -> `up`, zero `anon` grants, `SECURITY INVOKER` + empty `search_path`, tenancy/RLS/backup/reset coverage, Bombadil 5/5 PASS (1,576 states, 0 violations), and 21/21 Playwright captures at 320/390/1440 px.
- Post-Loop 037 (`#348`) bundle budget on merged `main`: `/` = `841.0 KB` <= `980 KB` (`139.0 KB` headroom); all client chunks = `1,421.3 KB` <= `1,515 KB` (`93.7 KB` headroom).
- Swift test suites green on merged `main`: `apple/MealCompanion` 120 tests in 10 suites (`0` failures); `apple/CraftRoutes` 35 tests in 7 suites (`0` failures).
- Dependency CVEs burned down (`#347`): root `pnpm audit` `42 -> 2` (Critical `2 -> 0`, High `11 -> 0`), `scripts/page-gate` `5 -> 0`.

## Merged Release Train

Every PR passed all required GitHub Actions & Vercel checks prior to squash-merge to `main`:

| PR | Commit | Scope |
|---|---|---|
| `#342` | `143130bf` | JADOS Wave 1 full integration (Shopping 04a–04d, Community 07a–07b, Workouts/Train, UI spacing polish, Apple HIG/VoiceOver accessibility); superseded Draft PRs `#337`–`#341` closed |
| `#347` | `0948620d` | Loop 056 — Dependency CVE burndown |
| `#345` | `e2526056` | Loop 041 — Housekeeper (dead exports & stale doc artifacts) |
| `#346` | `f8f07282` | Loop 053 — User-facing error message rewrite (web + iOS Swift) |
| `#348` | `a3d2e4d5` | Loop 037 — Cold-load trimmer (`/` `-135.3 KB`) |
| `#343` | `87035afb` | Loop 001 — Docs sweep (`0` broken links / missing paths) |
| `#344` | `e01e7e6b` | Loop 040 — Accessibility repair (44px touch targets, focus, heading & ARIA fixes) |

## Live Production & Device Verification

- Vercel production (`https://hf-mc-3320b3f7.vercel.app`) went READY on `e01e7e6bc62bdc3e596bdcd717a66b6c4f346a0c`; `GET /api/health` returned `{"ok":true,"db":"ok","version":"e01e7e6bc62bdc3e596bdcd717a66b6c4f346a0c"}`.
- All six new production API endpoints return `401` signed out (`GET /api/shopping/areas`, `POST /api/shopping/nearby-lunch`, `GET /api/shopping/handoff`, `GET /api/social/clubs`, `GET /api/social/reports`, `GET /api/social/dm-preferences`); `GET /api/does-not-exist-check` returns `404`.
- Signed Release iOS Build 9 (`JADOS`, `com.zerosum.mealcompanion.ios`, `0.1 (9)`) compiled from `e01e7e6b` (including `#342` Apple Accessibility and `#346` Swift error formatting) and installed onto `Devin Wiggins’s iPhone` (`00008160-000959062E20000A`) via `xcrun devicectl device install app`.
