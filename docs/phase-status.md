# Phase status

Moved out of `AGENTS.md` on 2026-12-09. Phase detail lives in the phase spec files in `docs/specs/`.

| Phase | What | Status |
|---|---|---|
| 0 | Auth cut-over (Supabase publishable key, retire legacy tokens) | landed — release A (release B PR #18 closed 2026-09-12, ruling 12 in docs/decisions/2026-09-12-wave4-rulings.md) |
| 1 | Catalog data, search | landed — catalog search ON in production since 2026-09-12: 13,694 USDA foods imported, R1 gate top-1 ≥ 82 % (measured 83.6 / 100.0 after the synonym load; receipts in docs/catalog/receipts/), see docs/catalog/relevance.md and docs/decisions/2026-09-12-session-rulings.md |
| 2 | — | landed |
| 3 | — | landed — PR #41 |
| 4 | — | landed — PR #41 |
| 5 | — | landed — PRs #44 #43, integrated #45 |
| 6 | — | landed — PR #42, integrated (MCP, crons, mounts) lane QINT |
| 7 | — | landed — PRs #44 #43, integrated #45 |
| 8 | Coach actions: the coach logs meals and edits plan slots on the user's instruction, with Undo (`docs/specs/phase-8-coach-actions.md`) | landed — T6 coach v2, PR #217 (2026-09-18); the actions, the compose card and Undo are in `docs/plans/2026-09-18-t6-coach-v2.md` |
| AI-first 2026-09-19 | profile-driven targets, onboarding, coach runs every card, Jev in the loop (`docs/plans/2026-09-19-ai-first-companion.md`) | landed 2026-09-19 — branch feat/ai-first-companion (squash-merged through zs-land) |
| Tidy + loops 2026-09-19 | One target authority, symmetric food membership, coach telemetry, onboarding grandfathering, data-integrity/readiness sweeps and the coach quality streak | landed (branch feat/tidy-and-loops) |
| Audit 2026-09-13 | full audit and fix (wf1 fix+land, wf2 gap round, wf3 production verify) | landed, results in `docs/audit/2026-09-13` |
| Loop 010 2026-09-14 | full product evaluation: 197 surfaces against `docs/features.md` acceptance criteria | 6 defects fixed and landed; 4 need a ruling, see `docs/audit/2026-09-14-loop010` |
| 9 | Tenancy and blank slate (`docs/specs/phase-9-tenancy-blank-slate.md`) | landed; target writers and server-owned tables are service-role only |
| 10 | Conversational onboarding, built as a six-step flow (`docs/specs/onboarding-as-built.md` is the behavioral reference, not the Phase 10 draft) | landed; the resume draft expires after 21 days |
| 11, 12 | Conversations and memory, coach tools | landed |
| 13 | Model lanes and food safety (`callModel`, pins in `lib/ai/lanes.ts`) | landed |
| 14 | Voice agent | retired (OD05); the dictation mics remain |
| 15, 16 | New-user plan and Today; adaptive TDEE handoff | landed |
| 17 | Meal occasion | landed (O1-O4a) |
| 18 | Open-world foods | built and dark until an account opens (`OPEN_WORLD_ENABLED`); no account is open |
| 19 | Day rebalance | landed |
| Waves 1-3 2026-10 | Owner decisions OD01-OD26, audit fixes, docs reconciliation (W127) | landed; ledgers in `docs/audit/` |
| Wave 4 2026-10-17 | Sync cut-down (#177, #181), recall matcher, regional priors spec, weekly canary, scale scripts, coach malformed-turn fix (#185) | code PRs merged: #145 #158-#168 #170-#172 #175-#177 #181 #183-#185; migrations merged and applied by the Mac session: #169 (`20270105110000`), #178 (`20270105110100`), #173 (`20270105100000`, `20270105100100`) |
| Audit release & Coach cards 2026-12-09 | Audit fix release (#306), `AGENTS.md` split into code map and phase status (#307), knip dead-code cleanup (#308), generative coach cards and tool steps (#311, #312, #314) | landed — PRs #306–#308, #311–#312, #314 |
| Phase 20 1a 2026-12-11 | Shopping sections and aisle overrides, price book (`PRICE_BOOK_ENABLED`), budget meter, Shop mode, recipe cost (`docs/specs/phase-20-meal-shopping-assist-1a.md`) | landed — PR #316 (migration `20270111090000`) |
| Phase 20 1b 2026-12-11 | Shopping List/Plan/Pantry/Budget panels, aisle jump chips, value table, cook from what you have, recipe filter chips and taste ranking (`docs/specs/phase-20-meal-shopping-assist-1b.md`) | landed — PRs #317, #318 |
| Phase 20 2a 2026-12-11 | Saved stores, per-store walk order, shop by store, exact GTIN-14 FDA food recall alerts, Cook mode, admitted ingredient swaps and batch prep (`docs/specs/phase-20-meal-shopping-assist-2a.md`) | landed — PRs #320, #321, #322 (migrations `20270112090000`, `20270112090100`) |
| JADOS Release 2026-12-13–14 | 4-destination shell (`/` Today, `/shop`, `/train`, `/community` + Dash), Shopping fluid UX, Onboarding polish, 22-tool MCP v2 + AG-UI 1.0, Liquid Dynamic Nutrition, HealthKit ingest v2, Training sessions, Community, native `apple/MealCompanion`, and removal of retired pre-JADOS components | landed & deployed — PR #323, production receipt PR #326 (`docs/audit/2026-12-13-jados-production-receipt.md`; 221 migrations recorded), pre-JADOS UI cleanup PR #328 |
| JADOS Craft Graduation 2026-12-15 | Train hub graduation lanes 1–5: saved lift routines & Next-time progression, strength programs, 4-week endurance plans, cycling rides, private GPS workout tracks & `apple/CraftRoutes`, private 1-to-1 activity shares (Gate 07a), on-demand Nutrition Review and offline portion correction | landed & deployed — PR #334 (migrations `20270120`–`20270123`; 225 migrations recorded), production receipt PR #335 (`docs/audit/2026-12-15-jados-craft-production-receipt.md`) |
| CI & Ops Hardening 2026-12-16 | Hourly ops-check workflow at `:45` (best-effort detection note) and 20-minute timeout cap on CI Build job | landed — PR #336 |
