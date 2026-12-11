# 04 — Social: the best meals for the cheapest prices

Goal: people share meals and weekly hauls with **real, checked** cost and macros, and others can safely
cook them on their own plan.

**Gate:** `docs/features.md` lists "Social features — rejected as a non-goal for a single-user app".
The app is now multi-user, but nothing here is built until the owner records a dated decision that
reverses that line (draft: `docs/decisions/<date>-social-and-accolades.md`). The app must stay fully usable
with Social off.

```mermaid
flowchart LR
  P["Author: meal or haul"] --> G["Ground ingredients + compute cost and macros"]
  G --> S["Privacy scrub preview"]
  S --> M["Moderation pre-check"]
  M --> F["Feed"]
  F --> V["Viewer's own rules check each post"]
  V --> X["Remix: re-scale to viewer's targets"]
  X --> L["Add missing items to viewer's list"]
```

| ID | Feature | What it does | Value | Size | Phase | Source | Builds on |
|---|---|---|---|---|---|---|---|
| P1 | Share link and image card (no feed) | Share one meal or recipe outside the app as an image card with cost per serving and app-computed macros | H | M | 2 | C | `components/ShareButton.tsx` share sheet, R1 |
| P2 | Opt-in community profile | Handle, display name, optional city or metro. Separate table, absent until the user opts in; 18+ only | H | M | 3 | N | New `community_profiles`; `isMinorOn` |
| P3 | Budget meal post | Photo (EXIF stripped), grounded ingredients, servings, macros, cost per serving, store chain and metro, optional receipt-checked tag | H | L | 3 | N+C | `lib/media/resize.ts`, account recipe snapshots, `PriceQuote` provenance |
| P4 | Viewer-safe feed | Every post is checked against the **viewer's** rules; blocked or unverified ingredients show a `RuleMark`; one toggle hides unsafe posts | H | M | 3 | N | `evaluatePolicy`, `components/ui/RuleMark.tsx`; never Jev |
| P5 | Remix to my plan | Re-scale to the viewer's targets, swap Avoided ingredients, add missing items to the list | H | M | 3 | N+C | `lib/recipes/adapt.ts`, `PutInMeal`, manual line add, R6 |
| P6 | Value sorts | Cheapest per serving, best protein per dollar, near my metro, under $30 / week hauls. Receipt-checked posts ranked apart from unchecked | H | M | 3 | N+C | P3 |
| P7 | Receipt-checked tag and price confirmations | Receipt-backed posts earn a tag; local shoppers tap `Same price` or `Price changed` | H | M | 3 | N+C | B5, feeds B10 crowd prices |
| P8 | Haul blueprints | Share a 5–7 day list and plan as one post; others preview it against their own pantry and rules before import | H | M | 3 | N | `ShoppingPreview.tsx` review screen |
| P9 | Low-noise reactions | `Save`, `Made it`, `Helpful`, short typed tips (substitution, store, prep). No free-text comments or DMs at launch | M | S | 3 | N+C | — |
| P10 | Report, block, hide | On every post; reasons include unsafe eating content, wrong allergen claim, fake price, copyright | Required | M | 3 | N+C | Moderation queue (06) |

## Notes

- P1 does not need the social reversal: it is the same one-way share sheet as "Share my week".
- A post never carries the author's targets, weight, conditions, allergens or Avoid list (06).
- A free-text "gluten-free" claim is ignored. The viewer's rules check decides every time.
