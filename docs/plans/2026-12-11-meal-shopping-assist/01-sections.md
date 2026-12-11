# 01 — Sections

Goal: the list matches the way a person walks the shop, in one store or across several.

Value H/M/L = benefit to a shopper. Size S/M/L = build effort. Source N = Neon, C = Claude.

| ID | Feature | What it does | Value | Size | Phase | Source | Builds on |
|---|---|---|---|---|---|---|---|
| S1 | 12 store sections | Today: 7 aisles including Other. Rename Protein to Meat and seafood; add Frozen, Bakery, Spices and condiments, Snacks, Household (non-food) | H | S | 1a | N+C | `lib/foods/aisle.ts` `AISLES`, `CATEGORY_AISLE`, `FOOD_DB` categories |
| S2 | Move a line to another section | Drag or pick a section; the choice is remembered for that food name on this account | H | S | 1a | N+C | Rule 0 in `aisleOf`, keys from `lib/foods/normalize.ts`; new `user_aisle_overrides` (RLS) |
| S3 | Shop mode | One-tap in-store view: bigger rows, done sections fold, screen stays awake, known running total | H | S | 1a | N+C | `components/ShoppingList.tsx` tick queue, unchanged sync |
| S4 | Shopping sub-sections | List · Plan · Pantry · Budget segmented bar instead of one long stack | H | M | 1b | N | `components/Segmented.tsx` (as in `FoodsTabs.tsx`), `ShoppingView.tsx` |
| S5 | Section jump chips | A chip row (`Produce 4 · Protein 2`) that scrolls to a section | M | S | 1b | N | DESIGN.md chip-row rule, `components/ui/Disclosure.tsx` |
| S6 | Saved stores | Store picks from the build flow become account rows, not `localStorage` | H | S | 2a | N | `components/shopping/build/StepStores.tsx`, `PlaceStore`; new `user_stores` (RLS) |
| S7 | Per-store walk order | Section order per saved store. Set by hand, or learned from the order lines are ticked (private) | H | M | 2a | N+C | S6; replaces the fixed order in `groupByAisle` |
| S8 | Shop by store | Toggle By aisle / By store → aisle; each line belongs to one picked store | H | M | 2a | N+C | S6, optional `store_id` on shopping lines |
| S9 | Recall alerts in the list and pantry | Exact GTIN-14 openFDA matches only, with reason and link | M | M | 2a | N | `lib/shopping/recall-match.ts`, `docs/research/2026-10-17-food-recall-alerts.md` |
| S10 | Household list | Invite one person to the same list; both can tick lines | H | L | H | C | New membership model (invite, accept, revoke). `ShoppingPeriod.people` is only a serving multiplier and shopping writes are account-owned online operations (`docs/features.md`), so this is new design, not an extension of sync |

## Notes

- S1 done check: at least 95 % of the 523 `FOOD_DB` rows classify outside Other (Neon's figure "460"
  was wrong; the file has 523 rows), and a hand-labelled sample of 100 rows is at least 95 % in the
  right section. Coverage alone does not prove correct grouping (Sol).
- S7 learned order is a suggestion the user accepts, never a silent reorder mid-shop.
- S10 is the first cross-account write in the app and changes the account-isolation contract
  (F-044, F-048). It needs an owner decision (Q7), a membership table with explicit consent and
  revocation, cross-account denial tests and a `security-review` pass before build.
