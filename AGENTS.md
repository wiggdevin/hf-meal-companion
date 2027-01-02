# Meal Companion — notes for any agent (Codex, Claude, Cursor)

**Not built for any one person.** The brand name is a name only: it names no user, client or
stakeholder. No account, default, reviewer or decision belongs to an individual, and "the first
client" in older docs is history only. Plans, decisions and recommendations never assign a person's
nutritionist, data or numbers to the product.

Phone-first, multi-user PWA. It tells each person what to eat and when, lets meals be ticked off,
and builds every meal from that account's current foods and rules. Profile onboarding records the
inputs needed to derive a target candidate; the server revision remains authoritative.

## Source of truth for numbers
The latest effective server `target_profiles` revision is the sole authority for calories, macros,
floors, pins and approved proposals. `Settings.activeTargetProfile` is a display cache.
A viewed date resolves the revision in force on that date (`effective_from` ≤ date, highest `rev`;
before the account's first revision, none — the server's own `activeProfile` rule; a date the
180-date cap dropped resolves to the oldest kept revision, `Settings.targetHistorySince` holding the
first date) from the bounded `Settings.targetHistory`, rebuilt from
the mirrored `target_profiles` rows on every sync pass (`targetRevisionOn` in `lib/targets/revision.ts`);
its training weekdays set that date's day type. The current cache is the revision in force today by
the same rule (a future-dated revision waits in the history; with every revision future-dated the
cache is `needs_profile`), never simply the highest `rev`. A row with any malformed number is rejected, never read as 0;
a pass with no parseable row returns a cached revision to `needs_profile`, and a pulled delete leaves
the cache. The only cached revisions kept without a mirrored row are saved ones not yet pulled.
The server's "today" for target revisions is `lib/server/account-day.ts` (t24b): the phone's own
day when the request carries one (sync batches and `GET /api/targets?date=` send it), else the
account's stored `time_zone`, the request's zone, and UTC only as the logged last resort (never
the deployment-wide `HEALTH_TZ`, which would be a personal default); the phone re-resolves its cache at local midnight (`lib/targets/day-roll.ts`).
`lib/profile/derive.ts` may create a candidate only from a complete profile;
`lib/targets/{client,revision}.ts` persists and reads it. No ramp or numeric fallback exists. A
missing revision means `needs_profile`; plan resolution and the coach never invent targets.
The original PRD is in the parent planning archive; its first-client
target numbers are historical examples, not defaults for any account. **Every number a new account
starts from is its own** (ruling `docs/decisions/2026-09-22-target-priors.md`): conservative
activity factors 1.20–1.70, recomp at 0 %, and the expenditure engine seeded from that account's own
formula TDEE — never from the historical first-client analysis, which owns the first client's numbers only. The
open steps (body-fat provenance, rate-based goals, the static → adaptive handoff, the test suite)
are `docs/plans/2026-09-22-tdee-engine-plan.md`.

## Commands
```sh
pnpm dev          # local, http://localhost:3000
pnpm test         # vitest, must stay green before any deploy
pnpm lint
pnpm build
pnpm timings      # p50/p95/n per path and step from client_timings (service-role read)
# Deploy: merge to main. Vercel Git integration builds production from main (since 2026-09-10).
# `vercel --prod` is retired and denied in .claude/settings.json — do not run it.
```

## Model routing (project rule, owner 2026-12-12)
This repo is exempt from the machine's standard subagent routing (`ZS_SUBAGENT_ROUTER=0` in
`.claude/settings.json`, overriding "Model lanes" and "Subagent routing" in `~/AGENTS.md`):
- **Default subagents, dynamic workflows, feature slices & audits:** **Gemini 4 Neon** (`gemini-4-neon`, high) whenever available; include `[pin]` in delegation titles so the global router holds the pinned model.
- **Planning, troubleshooting & cross-family review:** **GPT-6.3 Astra** (`gpt-6.3-astra`, effort `high`/`xhigh`).
- **Cross-family review of Astra-built code (or when explicitly requested):** **Claude Opus 5.5** (`claude-opus-5-5`).

## Checkouts and the dev server
- The repo's own folder (`meal-companion/`) is the primary checkout and stays on `main`, fast-forwarded.
  Never leave it on a feature branch or with uncommitted work: park unfinished work on a pushed
  `wip/<date>-<topic>` branch before you stop.
- Feature work happens in a worktree: `git worktree add ../wt/<topic> -b <branch> origin/main`.
  Remove the worktree after its PR merges (`git worktree remove ../wt/<topic>`).
- The dev server on :3521 runs from the primary checkout via `pnpm dev --port 3521` (the dev entry in `.claude/launch.json`). `predev` fetches `origin/main`; in `next dev` a red banner says when the running code
  is behind main (`lib/dev/freshness.ts`, `components/DevFreshnessBanner.tsx`). A worktree's own
  server uses another port (3523+) and is stopped when its work lands.

## Cloud threads (Claude Code Projects)
A thread in a cloud environment has its own clone, no Mac tools (zs-land, ZS Vault, zs-memory,
Codex/Grok, the local proxies) and no production credentials. The section above is for the
Mac; in a cloud thread these rules replace it:
- Work on one `feat/`, `fix/` or `chore/` branch in the thread's own clone. No `git worktree`, no
  `wip/` parking: push the branch and open a **draft** PR before the thread stops.
- Mark the PR ready only when it is done and CI is green, then stop: a cloud thread leaves the
  merge to the owner or a Mac session with zs-land, because a merge to `main` deploys production.
- Run `pnpm lint`, `pnpm exec tsc --noEmit` and the targeted `vitest` specs locally. The full
  suite, the integration tests (local Supabase) and the build run in CI; read CI, don't rerun it all.
- Never apply a migration, touch Vercel env, or call production Supabase. A PR that needs a
  migration in production says so in its first line; a Mac session applies it. If the migration
  must come before the code, the PR **stays a draft with the label `no-autopickup`** even when CI is
  green: the auto-merger takes every ready, green PR. Comment "READY FOR MIGRATION" instead.
- Second opinion: before marking a non-trivial PR ready, have a Claude reviewer subagent check
  the diff (BLOCK/WARN/NIT) and fix the verified findings. Say in the PR that Sol did not review it.
- Parallel threads: one thread per branch, never two threads on the same files. A new migration
  takes a fresh timestamp; check open PRs for a clash first (see the `20261229090000` reuse in
  `docs/handoffs/2026-10-08-stopping-point.md`).
- Runtime: Node 22, `corepack enable && pnpm install --frozen-lockfile`.

## Where things live
The full module map, with the deploy-order notes for each migration, is `docs/code-map.md`.
For the account routine, Oura deployment order, Coach sharing and dated changes, see the shared routine rows in that map.
Read the rows for the area you touch before you change it. Entry points:
- `lib/resolve.ts` `resolveDay` — one day on the phone; `lib/meals/*` builds the plates.
- `lib/targets/*`, `lib/profile/derive.ts` — the target revision authority (see above).
- `lib/policy/*` — food rules and allergy verdicts; `lib/server/candidate-foods.ts` — admission.
- `lib/sync/*`, `app/api/sync/*` — op-log sync; `lib/store.ts` — the phone projection.
- `lib/coach/*`, `lib/server/coach-turn/*` — the coach; `lib/ai/call.ts` — every model call.
- `components/today/*`, `components/dock/*`, `components/jados/*`, `components/ui/*` — Today, the JADOS 4-destination shell (`/`, `/shop`, `/train`, `/community`) and shared UI; `DESIGN.md` — the design contract.
- `app/train/*`, `components/training/*`, `lib/training/*` — Training sessions, routines, rides, plans, private GPS tracks, activity shares and Nutrition Review; `apple/MealCompanion/` & `apple/CraftRoutes/` — native Swift apps.
- `supabase/migrations/` — schema; many migrations must reach production before or after their code (the map says which).

## Rules that tests guard — keep them green
- Starter and suggested foods are filtered by the current account's explicit dietary rules.
  Historical ambiguous rules require review before seeding or suggestions. No generic account
  inherits the original client's gluten, dairy, apple, pouch or ritual preferences.
- Historical ritual slot ids and the `pouch` unit remain readable for explicitly saved data only.
  New account layouts generate `Meal 1` through `Meal N` from the account's admitted candidates and
  target: verified Eats in a closed food world; Favored and admitted universe foods in an open one
  (Phase 18 W8, `tests/meals/favored-never-limits.test.ts`, which also holds the open 30-date case).
- A food on Avoid never appears in any date's plan. In an open food world an Avoid mark on a family
  excludes every universe food of that family, at admission and, for a mark made on this device, at
  once (`tests/meals/open-world-layout.test.ts`, 365 dates).
- Favored favors and never limits in an open food world: a Favored food ranks higher, and a plate
  still uses another admitted food when that makes the better day (`tests/meals/favored-never-limits.test.ts`).
- A calorie change never moves the protein portion.
- The daily plan varies: sides near the best take turns by date, the day's sides and kinds of protein
  differ where the food list allows it, and a plate the day had already is the last choice (a day of quick
  meals, or one that uses up chosen foods, may repeat one). `appeal` (`lib/meals/templates.ts`) lowers a plate nobody would want (oil on fruit, peanut butter on rice, dry
  protein powder) and never removes it (`tests/meals/day-variety.test.ts`).
- Any date renders a complete day; there is no start date and no end date.
- Jev is never on the allergy path (Phase 18 W2a). Allergy decisions read deterministic evidence
  only: label or ingredient text, legacy tags, the food's name, stored non-Jev evidence, the
  whole-food class and the user's product check. A stored Jev-only flag (`listed`, `source = 'jev'`)
  is a hold: the food stays `unverified` ("Not verified") and is never `allowed`; only a logged
  review (`scripts/allergen-jev-holds.ts --review`) replaces it. Guarded by
  `tests/policy/facet-escalation-removal.test.ts`, including the check that no allergen decision in
  `lib/policy/` reads a Jev facet.
- Jev is never on the diet, religious or profile rule path either (Phase 18 W2c). Preference flags
  (`lib/policy/preference-marks.ts`) and profile hard rules (`lib/policy/profiles/hard-rules.ts`)
  read `lib/policy/diet-evidence.ts` only: the food's name and ingredient text, a tag that names the
  facet, stored non-Jev allergen evidence, stored `policy_categories`, the whole-food class and a
  verified starter's curated outcomes. A complete label blocks what it names but never clears an
  animal facet (`animal_product`, `meat`, `pork`, `beef`, `fish_seafood`, `shellfish`); it clears
  alcohol only. "Vegetable glycerin" and "shortening (palm)" stay unverified in v1; an ingredient
  parser (`lib/policy/diet-label.ts`) is a separate change with its own review. A food
  only Jev flagged is `unverified`, never `allowed`; a Jev `absent` clears nothing; a tag list that
  omits a facet is not proof of absence. Guarded by `tests/policy/diet-rule-jev-removal.test.ts`;
  the word-level decisions (a cut's species word, pescatarian, "eggplant", "beef tomato", oyster
  mushrooms) are pinned in `tests/policy/diet-evidence-edges.test.ts`. A non-allergen diet facet
  blocks with `facet:<facet>`, never `allergen:`. `scripts/diet-rule-jev-impact.ts` is the
  read-only per-account impact count (it takes no flag); the pre-merge run is
  `docs/audit/2026-10-05-w2c-impact.md`.
- Every generated candidate passes the D4 admission order before any score exists (Phase 18 W2b):
  only `allowed` foods with usable nutrition, less every Avoid family; ranking, similarity and Jev
  outputs order or connect admitted foods only. 500 random rule profiles over the full universe admit
  zero non-allowed foods (`tests/meals/open-world-safety.test.ts`).
- New suggestions need the current rule revision: a failed rule, Avoid or evidence read admits
  nothing, and an admission computed under an older `{ rulesVersion, evidenceVersion }` is never
  used (`tests/server/candidate-foods.test.ts`, `tests/foods/rules-freshness.test.ts`,
  `tests/migrations/food-world-clocks-db.test.ts`; the phone loader in `tests/foods/open-world-freshness.test.ts`).
- Ranking never changes a safety verdict (Phase 18 W7). The `pref-2` taste model
  (`lib/meals/preference.ts`) imports nothing beyond `lib/meals/occasion.ts`, reads only the
  soft-rule score (no hard rule, allergy or Avoid) and returns no verdict field; a taste dislike
  lowers rank and never excludes. With no taste values
  (`pref-0`, closed food-world accounts) `rankPlates` and `planDay` are the plain ranking and match
  its committed 365-date golden; a change to the plain ranking regenerates the golden and says why in
  its pull request (`docs/decisions/2026-12-31-daily-plan-variety.md`; `tests/meals/ranking-boundary.test.ts`, `tests/meals/pref2-baseline.test.ts`; formulas and
  monotonicity in `tests/meals/preference.test.ts`).

- No NHANES microdata and no race or ethnicity input (Phase 18 W1b, ruling
  `docs/decisions/2026-10-05-nhanes-aggregate-use.md`). Respondent rows, the survey id and every
  respondent-level field stay in the offline workspace; only aggregate rows `{ cohort, food_key, rate,
  n_eff }` with `n_eff >= 30` ship, keyed by the national adult root or sex by adult age band. Race and Hispanic origin
  are read only by the offline fairness audit (`docs/priors/w1b-fairness-audit.md`). Guarded by
  `tests/foods/nhanes-no-microdata.test.ts`, `tests/foods/priors-check-artifact.test.ts`,
  `tests/foods/nhanes-workspace-ignored.test.ts` and `tests/meals/ranking-boundary.test.ts`.
- Jev pair labels never reach a runtime path and never override the curated table (Phase 18 W1c):
  no import from `lib/meals/*` or the bundled pairing modules reaches `scripts/` or the Jev
  transport through any import form, side-effect, `export … from` and `require` included
  (`tests/foods/pairing-import-graph.test.ts`); a curated "not with this" pair stays
  excluded and no feature moves a scored pair below 0.3; with the co and Jev weights at 0 the bundled
  table equals the table built with no co term and no Jev labels, so every curated score stands
  (`tests/foods/pairing-formula.test.ts`); co weight > 0 requires holdout + replay, and no
  non-curated term carries a weight or a row without its evidence, at build or load
  (`tests/foods/pairing-activation.test.ts`); the NHANES
  `co` part ships only under the ruling and passes H1–H5 (`tests/foods/pairing-gate.test.ts`,
  `tests/foods/pairing-check-artifact.test.ts`); Jev never grades its own labels — the holdout is
  human-labelled only (`tests/foods/pairing-calibration.test.ts`).
- Favored rename, star merge and account move-over (Phase 18 W13, D13, D14, ruling
  `docs/decisions/2026-10-05-phase-18-open-questions.md` Q5). The wire name stays `eats` —
  `status = 'eats'`, the sync op, `add_to_eats`/`remove_from_eats` and `/api/foods/eligible`
  never rename; only the copy a person reads changes, to "Favored". A new account opens
  (`food_world = 'open'`) at onboarding completion (`lib/profile/onboarding-client.ts`
  `persistCompletedOnboarding` / `persistSkippedOnboarding`, first completion only) with 0
  default or inherited Favored marks. Only a brand-new account (`first_opened_at` after the
  onboarding cutover, `lib/profile/onboarding-cutover.ts`) gets that default: the conditional write
  also requires it, and `readFoodWorldState` never marks a grandfathered account that finished the
  Today invite `openDefaultPending` (audit 2026-10-10 A091). The open is durable (`lib/foods/world-open-client.ts`): a
  pending intent in the account's META store, re-posted after every successful sync
  (`lib/sync/post-sync.ts`) until the server answers 200 open, 423, 409 `condition_review` or
  another final 4xx. The retry sends `intent: "onboarding_default"`, which `setFoodWorld`
  (`lib/server/food-world.ts`) is one conditional write (`... where food_world_set_at is null`)
  on `user_settings.food_world_set_at` (migration `20261227090100`, **must be applied to
  production before this code merges**), so once the account is stamped the default changes
  nothing, whatever the interleaving — a backend-side guarantee, needing no UI change, that the
  retry can never re-open an account a person already decided about. It then answers 200 with the
  account's own world, and the phone clears the intent on `closed` as well as `open`. An explicit
  Settings POST (no `intent`) always applies and restamps. The legacy zero-food auto-seed
  (`lib/foods/today-starter.ts`) is the SERVER's decision, so every device agrees: it runs only on
  `GET /api/foods/world` answering `{ world: "closed", starterSeed: true }`
  (`readFoodWorldState`). The same migration adds `food_world_default_due_at`, which a trigger
  stamps in the write that first sets `onboarded_at` (and, like `food_world_set_at`, refuses from
  the signed-in user); an account with that stamp, no `food_world_set_at`, still closed and
  openable (released, not held, no unconfirmed condition) is `openDefaultPending` and never
  seeds on any device — and a device that reads it takes the open default over. A legacy account
  (no stamp), an explicit closed choice, or a default that can never open the account by policy
  seeds as the closed world always did; an open account, a row the server has not onboarded, a
  failed or partial read seeds nothing.
  An existing account keeps its Eats marks as Favored marks, unchanged, when it opts in —
  `POST /api/foods/world` never writes `user_food_prefs`. A held account
  (`OPEN_WORLD_HOLD_USER_IDS`) never sees the invitation (`GET /api/foods/world/invitation`) and
  stays `closed`. The one-time star merge (`scripts/star-to-favored.ts`) turns a live
  `favorites_foods` star into a Favored mark by name family, unless the family is already on
  Avoid (any Avoid pref of the family, never a capped ref set, a soft-deleted user food included
  as `_favor_family_avoided` reads it) — never overriding it — skips a
  star on another account's food, reads account rows with the owner's explicit `user_id`, runs
  under plain `tsx` (no `server-only` import), and converges to 0 further writes on a second run.
  Guarded by `tests/foods/food-world.test.ts`, `tests/foods/today-starter.test.ts`,
  `tests/migrations/food-world-markers-db.test.ts`, `tests/foods/star-to-favored.test.ts`, `tests/foods/star-to-favored-cli.test.ts` and
  `tests/onboarding/open-food-world.test.ts`.

## Data model in one line
`Food { id, name, role: protein|carb|fat, unit, perUnit: {protein,carbs,fat}, kcalPerUnit?, status: eats|avoid, note?, noCook?, updatedAt }` (`kcalPerUnit`: measured energy, W004).
Nothing is deleted; "avoid" keeps the note ("hurt on 9/12") so the user can bring it back.

## Sync and MCP
Rows for sign-in, sync, MCP, coach threads, export and backup are in `docs/code-map.md`.
Runtime env: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Optional Jev env: `TYPESAFE_API_KEY` (server-only; ZS Vault `typesafe_api_key`). Integration-test env: `SUPABASE_TEST_URL`, `SUPABASE_TEST_ANON_KEY`, `SUPABASE_TEST_SERVICE_ROLE_KEY`, `SUPABASE_TEST_DB_URL`, `SUPABASE_TEST_USER_ID` — see `.env.example`. A missing key or any Jev timeout, provider error or malformed answer falls through to the non-Jev path.

## Design contract
**Harvest (2026-10-01, branch `feat/nutrition-look`, from the owner's Premium Meal Card reference) — `DESIGN.md` at the
repo root is the contract; `app/design-tokens.css` is its export (regenerate with Google Design MD CLI version 0.3.0;
never hand-edit).**
An oat stone ground with a 3 % matte grain (`.harvest-ground`, pure CSS); ivory cards with a soft warm drop; one olive
primary `#4F5343` with cream `#E2DCD0` content and the reference's inset bevel (buttons are pills); beige trays; ivory
sheets over a charcoal scrim. Matte charcoal `#1D1D1C` is reserved for the meal card and the dock: the global `.matte`
class remaps the text roles to cream inside them and `.matte-reset` maps them back (the beige tray). The meal card shows
the food photo in true colour with a sweeping 72 px curve, a cream Fraunces title and the calorie figure in the display numeral (`numeral text-numeral-md`), the diamond
ornament, the olive spec panel (Protein / Carbs / Fat) and a beige tray curved at its upper left. Type is Fraunces
over Plus Jakarta Sans, self-hosted through `next/font` in `app/layout.tsx`. **Bold & modern (2026-10-19):** deeper grounds (`lib/design/grounds.ts`), display numerals `text-numeral-xl|lg|md` (with `.numeral`: tabular), the `ink` CardFrame tone for hero cards and the contrast step (a card inside a card steps one shade, never repeats its parent). Muted harvest macros: persimmon, plum, sage,
Dijon, slate. Yellow, orange and red each have a base, an ink and a wash token (DESIGN.md §Colors).
4 px rhythm; ≥ 44 px targets.
**Liquid motion (2026-10-01):** nothing appears or vanishes in a cut. Four springs (smooth, snappy, bouncy, gentle) live in
`lib/design/motion.ts` with CSS `linear()` twins (`--ease-spring-*`, `--dur-spring-*`) in `app/globals.css`; use them, never
a new duration. Grow a container with `components/ui/AutoHeight.tsx` (springs sudden changes, follows gradual ones),
open anything that expands with `components/ui/Disclosure.tsx` (`Disclosure`, or `DisclosurePanel` under your own toggle), and hide content that is animating out from assistive tech with
`useIsPresent`. Today's top card is one Day card (`components/today/DayCard.tsx`): Calendar and Overview faces in
one container; the meal card opens as a container transform (`components/ui/MealPhoto.tsx` keeps the photo unstretched).
Rulings: `docs/decisions/2026-10-01-liquid-day-card-rulings.md`.
The selected meal and snack cards use local illustrative food photos only when their
current ingredient names support the subject; `lib/today/meal-art.ts` owns the choice, and
`docs/design/meal-card-image-sources.md` records the assets. Unknown dishes get the app-owned olive art.
**Components never name a colour, and never set type, colour or borders in a `style` object** (`tests/design/inline-style.test.ts`; use `text-title`, `text-overline`, the role utilities, `border-hairline`, `Tag`). ESLint rejects hex and tinted `rgb()` literals in `app/` and `components/`;
use a token (`app/design-tokens.css`) or a role (`app/globals.css`: `--grad-ink`, `--grad-panel`, `--shadow-card`,
`--color-on-primary`, `--color-selected` …). A theme change edits token values only. The browser chrome colour is
`lib/design/theme-color.ts`. Legacy token names in `app/globals.css` are kept and remapped; never remove one.
Lint the contract with Google Design MD CLI version 0.3.0 before changing it.
The "Natural" theme is archived at `docs/design/archive/natural-2026-09-22/` (tag
`theme-natural-2026-09-22`); Motion lives in git history before `feat/nutrition-look`, Fresh in its first commit.
Nothing reads from any of them.
This palette is specific to Meal Companion.

## Where the plan lives
| Path | What |
|---|---|
| `docs/architecture.md` | System architecture, v2.2. |
| `docs/features.md` | Feature list. |
| the phase spec files in `docs/specs/` | One spec file per phase. |
| `docs/plans/2026-09-11-phase-3-4/` | Phase 3 + 4 lane plans and shared contracts (wave 3). |
| `docs/audit/2026-09-13/` | Full audit (98 confirmed findings), rulings, and the three runnable fix workflows. Start at `docs/audit/2026-09-13/HANDOFF.md`. Plan: `docs/plans/2026-09-13-audit-fix-plan.md`. Rulings: `docs/decisions/2026-09-13-audit-rulings.md`. |

The original PRD in the parent planning archive has target numbers for
the original client; they are not defaults or acceptance targets for new accounts. The effective server
target revision owns each account's calorie and macro numbers. The historical first-client analysis is for that client only.

## CI and branches
Branch names: `feat/`, `fix/`, `chore/`. Conventional commits. One feature, one branch, one squashed commit on the default branch.

CI is the gate. On the Mac, before a PR, run `pnpm test` once locally, plus lint and a type check (a cloud thread runs targeted specs only; see above). Do not run the full suite a second time — a red CI check gets a targeted rerun of the failing spec, not a full rerun.

Vercel Git integration deploys from `main`. `vercel --prod` is retired and denied in `.claude/settings.json`.

Full detail: `docs/CONTRIBUTING.md`.

## Phase status
`docs/phase-status.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
