# High Frequency Meal Companion

A phone-first, multi-user PWA; Not built for any one person. It tells each person what
to eat and when, lets them tick meals off, and builds meals from the foods
they can eat right now.

Live: https://hf-mc-3320b3f7.vercel.app

## Stack

- Next.js 16.4.5, React 19, TypeScript
- Tailwind 4
- Supabase (project `fivatgdpuenszxxnijpc`) for sync and the MCP server
- Vitest for tests
- pnpm 11.25.0, Node 22
- Deployed on Vercel (project `hf-meal-companion`)

## Quick start

```sh
pnpm install
pnpm dev
```

Open http://localhost:3000.

Production: https://hf-mc-3320b3f7.vercel.app (built from `main` by Vercel; `GET /api/health`
answers the deployed commit).

### Verify a change by hand

1. `pnpm dev`, open http://localhost:3000 and sign in (local Supabase: `scripts/test-stack.sh`).
2. On Today, open a meal card and tick it eaten; the calories left in the Overview face drop.
3. Tap +, "Log a food", pick one food and save; it shows on Today and survives a reload.

`mise.toml` selects Node 22 (tests fail under Node 24) and unsets the shell's stray
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`; run `mise trust` once.

Copy `.env.example` to `.env.local` and fill in real values for local
Supabase sync. The app runs without them; sync stays off until they are
set.

Profile onboarding derives each user's targets from their own profile, and the Dash assistant can
operate schedule, body-log, profile, target, shopping and Eats/Avoid cards with Undo.

### Current product surface (post PR #323–#336)

- **JADOS 4-destination shell (`/` Today, `/shop` Shop, `/train` Train, `/community` Community):**
  bottom tab capsule with the Dash contextual assistant beside it and Profile under `/settings`.
  Today pairs daily targets, meal cards, offline portion correction and recipe Cook mode; legacy
  paths (`/body`, `/foods`, `/recipes`, `/week`) stay routed cleanly.
- **Shopping & recipes (Phase 20 1a/1b/2a, PR #316–#322, #323):** List, Plan, Pantry and Budget
  panels, per-account aisle overrides, price book (`PRICE_BOOK_ENABLED`), Shop mode, saved stores,
  per-store walk order, shop-by-store and store comparison, exact GTIN-14 FDA food recall alerts,
  Cook mode, admitted ingredient swaps and batch prep.
- **Training, Health & Nutrition Review (PR #323, #334–#335):** `/train` hosts live lift, run and
  cycling ride sessions, saved lift routines with Next-time progression, device-local strength
  programs and 4-week endurance plans, private GPS workout tracks (paired with `apple/CraftRoutes`),
  private 1-to-1 activity shares (Gate 07a), Liquid Dynamic Nutrition overlays, HealthKit ingest v2
  and on-demand Nutrition Review (`/api/nutrition/review`).
- **Community, MCP v2 & AG-UI 1.0 (PR #323):** `/community` (18+ gated tribes, moderated posts,
  safe recipe adaptation), 22-tool per-user MCP server (`app/api/mcp/`, Claude Code plugin in
  `plugin/`), and streaming AG-UI 1.0 SSE (`app/api/ag-ui/`).
- **Native Apple apps (`apple/`):** [`apple/MealCompanion/`](apple/MealCompanion/README.md)
  (Swift 6 + SwiftUI macOS/iOS/watchOS client with HealthKit sync, CLI and stdio MCP server) and
  [`apple/CraftRoutes/`](apple/CraftRoutes/README.md) (internal iOS GPS route recorder/exporter).
- **CI & ops checks (PR #336):** hourly ops-check monitoring at `:45` (best-effort GitHub Actions
  schedule) and bounded 20-minute CI Build timeout.

### Runtime environment & feature gates

AI routes use `GEMINI_API_KEY`; optional Jev routing, ranking and verification uses the server-only
`TYPESAFE_API_KEY` and falls through when unavailable. Set `RECIPE_PLANNING_USER_IDS` to a
comma-separated list of account UUIDs for recipe/shopping access; it is closed by default in
production. An explicit `*` enables all accounts, and local loopback Supabase enables it when the
variable is absent. This flag gates app workflows, not access to published shared recipe content
through Supabase. Private plans, favorites, shopping, training and social data remain account
scoped. See [`docs/recipes/pilot-release.md`](docs/recipes/pilot-release.md) and the production
release receipts in [`docs/audit/2026-12-13-jados-production-receipt.md`](docs/audit/2026-12-13-jados-production-receipt.md)
and [`docs/audit/2026-12-15-jados-craft-production-receipt.md`](docs/audit/2026-12-15-jados-craft-production-receipt.md).

## Commands

```sh
pnpm dev                    # local dev server
pnpm lint                   # eslint + pnpm lint:docs
pnpm lint:docs              # verify docs/features.md and docs/architecture.md paths
pnpm test                   # vitest, must stay green before any deploy
pnpm exec tsc --noEmit      # type check
pnpm build                  # production build
```

## Project layout

| Path | What |
|---|---|
| `app/` | Next.js routes: Today (`/`), `/shop`, `/train`, `/community`, `/foods`, `/settings`, `/coach`, plus APIs (`app/api/sync/`, `app/api/mcp/`, `app/api/ag-ui/`, `app/api/recipes/`, `app/api/shopping/`, `app/api/training/`, `app/api/nutrition/`, `app/api/social/`, `app/api/health/`) |
| `components/` | UI: JADOS 4-destination dock (`components/dock/`, `components/jados/`), Today, Foods, Shopping, Training (`components/training/`), Community (`components/social/`), Cook mode and shared sheets |
| `lib/` | Food data, meal rules, recipe catalog, shopping planner, training sessions/routines/tracks/shares, Liquid Dynamic Nutrition, expenditure, store and server-only Supabase layer |
| `apple/` | Native Swift apps: `apple/MealCompanion/` (macOS/iOS/watchOS + HealthKit) and `apple/CraftRoutes/` (iOS GPS route recorder/exporter) |
| `plugin/` | Installable Claude Code plugin for the per-user MCP v2 server |
| `supabase/` | Ordered SQL migrations (225 applied in production) and local Supabase configuration |
| `docs/` | Architecture, features, code map, phase status, specs, audit receipts and contributing rules |
| `scripts/` | Build scripts, docs/policy checks, capture/coach evaluators, backup/restore and local test-stack tooling |
| `tests/` | Unit, boundary, UI and integration regression tests, grouped by domain |

See [`AGENTS.md`](AGENTS.md) for domain rules and [`docs/code-map.md`](docs/code-map.md) for the path-by-path map. Recipe eligibility uses each
account's current rules and Avoid list; there are no hardcoded personal food exclusions.
A calorie change never moves the protein portion.

## Local integration test stack

`pnpm test:integration` needs a Supabase branch or local stack (`SUPABASE_TEST_URL` etc., see
`scripts/db-branch.sh`). `scripts/test-stack.sh` stands up a throwaway local one instead of
using a remote branch — on ports 56321 (API) / 56322 (DB) / 56320 (shadow DB), project_id
`mc-care-test`, so it never collides with meal-companion's own dev stack (54321/54322/54320) or
any other project's local Supabase stack on this machine. It verifies the real `docker ps`
container and schema before migrating or seeding anything; see the comment at the top of the
script for the full design and the safety checks.

```sh
scripts/test-stack.sh              # start (or reuse) the isolated stack, migrate, write env
source .supabase-test/.env && pnpm test:integration
scripts/test-stack.sh stop         # tear down only this stack
```

## Docs

- [`AGENTS.md`](AGENTS.md) — rules for every agent and contributor; start here.
- [`docs/ux/north-star.md`](docs/ux/north-star.md) — what good design means here.
- [`docs/code-map.md`](docs/code-map.md) — where each module lives, with migration deploy order.
- [`docs/phase-status.md`](docs/phase-status.md) — what each phase shipped.
- [`docs/evals/capture-evaluation.md`](docs/evals/capture-evaluation.md) — capture evaluator commands, denominators, route provenance and smoke-set limits.
- [`docs/architecture.md`](docs/architecture.md) — system architecture.
- [`docs/features.md`](docs/features.md) — feature list and pilot behavior.
- [`docs/recipes/pilot-release.md`](docs/recipes/pilot-release.md) — pilot release sequence and seed operation.
- [`docs/recipes/pilot-source-rights.md`](docs/recipes/pilot-source-rights.md) — original recipe provenance and nutrition limits.
- [`docs/specs/`](docs/specs/) — phase specs.
- [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) — branch, commit, test,
  and deploy rules.
- [`lib/profile/energy.ts`](lib/profile/energy.ts) — complete-profile target derivation;
  historical first-client numbers are not defaults.
