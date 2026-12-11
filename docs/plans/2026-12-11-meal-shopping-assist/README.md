# Meal Shopping Assist — planning project

Status: **proposed** (2026-12-11). No code yet. Owner decisions in [08-open-questions.md](08-open-questions.md)
gate Phases 2 and 3.

The Meal Shopping Assist turns the existing Foods → Shopping pilot into a full grocery companion
with five areas: **Sections, Budgeting, Recipes, Social sharing and Accolades**. It builds on code that is
already on `main` (aisle grouping, the build-my-list flow, the `PriceQuote` maths in
`lib/shopping/aggregate.ts`, OSM store search, pantry photos, 24 original recipes) and does not re-plan it.

How it was made: Gemini 4 Neon read the repo and wrote a full plan
([sources/gemini-neon-plan.md](sources/gemini-neon-plan.md)). Claude wrote an independent draft from the
code ([sources/claude-draft.md](sources/claude-draft.md)), checked Neon's file claims against the
code, and merged the two. Each feature names its source: **N** Neon, **C** Claude, **N+C** both.

## Reading of "Sections"

Store sections: the list grouped and ordered the way a person walks a shop. Today the list has 7 fixed
aisles (`lib/foods/aisle.ts`); frozen, bakery, deli, spices and household items fall into Pantry or
Other. Second meaning, also planned: split the long Shopping screen into sub-sections
(List · Plan · Pantry · Budget).

## Step flow

```mermaid
flowchart TD
  A["Phase 1a: sections + price book + budget meter"] --> B["Phase 1b: sub-sections, pantry-first recipes, protein per dollar"]
  B --> C{"Owner: open Shopping to all accounts?"}
  C --> D["Phase 2: receipts, stores, cheaper swaps, cook mode, private accolades"]
  D --> E{"Owner: reverse the 'social rejected' entry?"}
  E -->|yes| F["Phase 3: community feed, crowd prices, public accolades"]
  E -->|no| G["Stop at private + OS share sheet"]
  F --> H["Done check: privacy audit + 18+ gate + launch gate pass"]
```

## How prices flow (the spine of the plan)

```mermaid
flowchart LR
  subgraph Sources
    M["Price typed at check-off"]
    R["Receipt photo"]
    K["Kroger Product API"]
    CR["Crowd median (n ≥ 3)"]
  end
  subgraph Core["lib/shopping"]
    Q["PriceQuote (source, store, date, package)"]
    AG["aggregate.ts: total, budgetMet, unknownReasons"]
  end
  subgraph Surfaces
    BM["Budget meter"]
    RC["Cost per serving on recipes"]
    SW["Cheaper swaps"]
    PO["Social post cost"]
  end
  M --> Q
  R --> Q
  K --> Q
  CR --> Q
  Q --> AG
  AG --> BM
  AG --> RC
  AG --> SW
  AG --> PO
```

A missing price stays **unknown** everywhere. The app never fills a gap with a national average.

## Timeline

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %b %d
  section Private
  Phase 1a sections + prices      :p1a, 2026-12-14, 14d
  Phase 1b sub-sections + recipes :p1b, after p1a, 14d
  Phase 2 receipts, stores, cook  :p2, after p1b, 35d
  section Social (gated)
  Owner decision + safety review  :dec, after p1b, 7d
  Phase 3 community               :p3, after p2, 49d
```

Dates are planning estimates for one builder lane, not commitments.

## Files

| File | What it holds |
|---|---|
| [00-current-state.md](00-current-state.md) | What already exists, per area, with file paths (checked against `main` at `9b5c173`) |
| [01-sections.md](01-sections.md) | Store sections, per-store order, shop mode, household list |
| [02-budgeting.md](02-budgeting.md) | Price book, budget meter, receipts, price sources and their order |
| [03-recipes.md](03-recipes.md) | Cost per serving, pantry-first, swaps, cook mode, importer, catalog growth |
| [04-social.md](04-social.md) | Budget-meal posts, viewer-safe feed, remix, haul blueprints |
| [05-accolades.md](05-accolades.md) | Trend-based milestones, safe-pace guard, share cards |
| [06-safety-privacy.md](06-safety-privacy.md) | Data that is never shared, ED safeguards, 18+ gate, moderation |
| [07-roadmap.md](07-roadmap.md) | Phases, scope, flags, migrations and the done check for each phase |
| [08-open-questions.md](08-open-questions.md) | Owner decisions, multiple choice, audited by GPT-6.2 Sol |
| [sources/](sources/) | The raw Neon plan and the Claude draft |

## Rules this plan keeps (from AGENTS.md and docs/features.md)

- Allergy and Avoid decisions stay deterministic and fail-closed. Jev is never on that path.
  Community posts are re-checked against **each viewer's** rules.
- No person's data or numbers become another account's default (a shared recipe is re-scaled to
  the viewer's own targets).
- Neutral framing. No guilt streaks; milestones are cumulative and never reset to zero.
- Account data stays private by default (RLS per user). Social data lives in separate opt-in tables.
- `docs/features.md` lists **Social features — rejected** (single-user era). Phase 3 needs a written
  owner decision that reverses it before any build starts.
