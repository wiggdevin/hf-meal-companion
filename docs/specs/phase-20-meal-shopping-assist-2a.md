# Phase 20 (2a): Stores and cooking

Date: 2026-12-11. Revision 2 (after Sol spec review: 7 BLOCK, 8 WARN, all taken). Owner: Devin.
Status: spec for the 2a build. Base: `main` at 0394792 (after 1b, #317 and #318).
Plan: `docs/plans/2026-12-11-meal-shopping-assist/` (07-roadmap Release 2a: S6, S7, S8, S9, R5, R6, R8).

```mermaid
flowchart LR
  S6[Saved stores S6] --> S7[Walk order S7]
  S6 --> S8[Shop by store S8]
  F[openFDA daily fetch] --> S9[Recall alerts S9]
  R5[Cook mode R5]
  R6[Ingredient swap R6]
  R8[Batch prep R8]
```

## Problem Statement

The stores a person picks in the build flow live in one browser's storage: a second phone, a
cleared browser or a sign-out loses them. Every store gets the same fixed section order, but no
two stores are laid out alike. A person who shops at two stores cannot split the list between them.
The app knows the barcode of many catalog foods but never says when one of them is recalled.
A recipe shows the authored batch amounts and a wall of method text, which is hard to follow at
the stove; the app cannot swap an ingredient the person does not have for one their rules allow;
and it never helps cook two or three recipes in one session so fresh food is used before it spoils.

## Solution

1. **Saved stores (S6).** A store picked in the build flow is saved to the account. The store
   step, Shop mode and the list read the saved stores on any device. Picks already in this
   browser are copied to the account once, then the browser copy is removed.
2. **Walk order per store (S7).** Each saved store can have its own section order, set by hand
   (move a section up or down). In Shop mode with a store chosen, the order in which the person
   ticks sections is noted; at the end of the trip the app offers it next time as "Use the order
   from your last trip?". It is only a suggestion; nothing reorders while a person shops.
3. **Shop by store (S8).** With at least one saved store, the list has a By aisle / By store
   toggle. Each line can be assigned to one saved store. By store groups the list by store, each
   in that store's walk order, then the lines with no store.
4. **Recall alerts (S9).** Once a day the server fetches new openFDA food enforcement records and
   reads the UPC/GTIN codes printed in them. A list line or pantry row is flagged only when its
   catalog food carries exactly one GTIN and that GTIN is named in a recall. The flag shows the
   reason, the class, the lot and date scope FDA printed, and a link to the FDA record, under
   "Recall report" with "Check the lot and date on your package" (a code names a product, not a
   lot). No fuzzy match; brand and name never alert.
5. **Cook mode (R5).** From a recipe, Cook opens a full-screen view: the ingredients at the
   accepted serving (or one serving when none is accepted), then the steps one at a time. A step
   that names a time ("8 minutes", "5 to 7 minutes") gets a tap-to-start timer. The screen stays awake.
6. **Ingredient swap (R6).** In a recipe's ingredient list, Swap offers foods the account's rules
   admit right now, including whole-dish rules such as kosher meat and dairy. Picking one updates
   the macros (and the cost, when prices are on). A failed or stale rule read offers no swap.
7. **Batch prep (R8).** On Plan, Batch prep suggests two or three eligible recipes that share
   fresh ingredients, with a prep order and the planner's existing reuse words (at most three
   days; follow each recipe's storage instructions).

## User Stories

1. As a shopper, I want my picked stores saved to my account, so that my second phone has them.
2. As a shopper, I want my stores kept after I sign out and in, so that I do not pick them again.
3. As a shopper, I want the stores I picked before this change copied over once, so that nothing is lost.
4. As a shopper, I want to remove a saved store, so that a closed store stops showing.
5. As a shopper, I want Shop mode's store menu to list my saved stores, so that prices keep their store.
6. As a shopper, I want to set the section order for one store, so that the list follows its layout.
7. As a shopper, I want a different order for each store, so that two stores do not share one layout.
8. As a shopper, I want the app to notice the order I shop a store in, so that I do not set it by hand.
9. As a shopper, I want that order offered, not applied, so that the list never jumps on me.
10. As a shopper, I want to decline the offered order, so that my hand-set order stays.
11. As a shopper, I want the list to stay in one order for the whole trip, so that I keep my place.
12. As a shopper with two stores, I want to assign a line to a store, so that I know where to buy it.
13. As a shopper, I want the list grouped by store then section, so that I finish one store first.
14. As a shopper, I want lines with no store kept in their own group, so that none go missing.
15. As a shopper, I want to switch back to By aisle, so that one-store trips stay simple.
16. As a shopper, I want an alert on a list line that is recalled, so that I do not buy it.
17. As a cook, I want an alert on a pantry item that is recalled, so that I do not eat it.
18. As a cook, I want the alert to say why and how serious it is, so that I can judge it.
19. As a cook, I want a link to the FDA record, so that I can read the official notice.
20. As a cook, I want no alert from a brand or a name alone, so that I am not scared for nothing.
21. As a cook, I want the app never to say "no recalls", so that I do not trust a gap.
22. As a cook, I want Cook to fill the screen, so that I can read it from the counter.
23. As a cook, I want one step at a time with next and back, so that I keep my place.
24. As a cook, I want amounts for the serving I accepted, so that I do not do the maths.
25. As a cook, I want one serving's amounts when I accepted nothing, so that the numbers still fit me.
26. As a cook, I want a timer on a step that names a time, so that I do not need another app.
27. As a cook, I want the screen to stay on, so that I do not unlock it with wet hands.
28. As a cook, I want to be told when the screen may lock, so that I am not surprised.
29. As a cook, I want Escape or Close to leave Cook, so that I return to the recipe.
30. As a cook, I want to swap an ingredient I do not have, so that I can still make the recipe.
31. As a cook with an allergy, I want only foods my rules allow offered, so that a swap is safe.
32. As a cook, I want no swap offered when my rules could not be read, so that nothing unsafe slips in.
33. As a cook, I want the macros and cost to change with the swap, so that I see what it does.
34. As a cook, I want the swap to show in Cook, so that I cook what I chose.
35. As a planner, I want two or three recipes that share fresh food, so that nothing spoils.
36. As a planner, I want the shared foods named, so that I see why they were grouped.
37. As a planner, I want a prep order, so that the longest dish starts first.
38. As a planner, I want to know how long the cooked food keeps, so that I eat it in time.
39. As a planner, I want to add a batch's missing ingredients to the list, so that one tap shops it.
40. As a screen-reader user, I want Cook, the timers, the swap list and the toggles labelled, so that I can use them.

## Implementation Decisions

- **D1. Gates.** Every new route uses `requireRecipeUser` (the `RECIPE_PLANNING_USER_IDS`
  allowlist). The recall cron is the only route outside it; it uses the existing `CRON_SECRET`
  job check. `PRICE_BOOK_ENABLED` stays off in production; R6 cost uses the existing cost path, which
  is dark without it.
- **D2. Migration A (stores), one file, applied before its code.**
  - `user_stores`: `user_id`, `place_id text` (1–200 chars, the OSM id `node/123` the price rows
    already store in `user_price_quotes.store_id`), `name` (1–120), `lat`, `lon` (nullable:
    browser picks from before store ids carry no position), `aisle_order text[]` (nullable),
    `suggested_order text[]` (nullable), `suggested_at`, `created_at`, `updated_at`.
    Primary key `(user_id, place_id)`. At most 12 stores per account (checked in the route).
    Order arrays hold aisle ids only (checked against `AISLES` in the route), no duplicates.
  - `shopping_lines.store_place_id text null` (1–200 chars).
  - `user_stores.rev int not null default 1`, bumped on every write.
  - RLS on with an owner select policy; `revoke all`, then `select` only for `authenticated` and
    all for `service_role`, as `user_price_quotes` does (Sol 2a BLOCK: owner RLS alone does not
    enforce the pilot gate or the cap). All writes go through the gated routes with the service
    client and an explicit `user_id`.
  - The 12-store cap is a `before insert` trigger that takes `pg_advisory_xact_lock` on the user
    and counts, so two concurrent inserts at 11 cannot both pass.
  - `shopping_lines (user_id, store_place_id)` is a composite foreign key to
    `user_stores (user_id, place_id)` `on delete set null (store_place_id)` (Postgres 15+), so a
    line can only name a store its own owner saved, whatever path writes it.
  - A down file, the tenancy fixtures and table-ops entry, the backup table list.
- **D3. S6 routes and client.** `GET/PUT/DELETE /api/shopping/stores` (60 per minute, 2 KB body):
  list, upsert one `{placeId, name, lat?, lon?}`, delete one by `placeId`. Delete sets the lines
  that name it to no store (the foreign key). The store step shows the account's saved stores as
  their own list, each with Remove, above the nearby search; picking a search result saves it.
  The build's five picks are chosen from saved stores (the 5-pick build cap and the 12-store
  account cap are separate). One-time import: `POST /api/shopping/stores/import` takes every
  browser pick with a non-null id in one request and inserts only (`on conflict do nothing`, so a
  store renamed or removed elsewhere is not overwritten or brought back); the browser key is
  removed only after a 200. A legacy pick with `id: null` is dropped (it cannot be matched to a
  place). Shop mode and the list read the saved stores. The storage-keys test is updated.
- **D4. S7 walk order.** `groupByAisle` gains an optional order argument; with none it is exactly
  today's order, so the other callers do not change. A store's order is `aisle_order`, and any
  section it does not name follows in the default order. Shop mode's store menu shows whenever
  saved stores exist, pricing on or off, and selects by `placeId` (not by array index). The order
  is frozen when a store is chosen (the trip start) and stays until the person picks another store
  or exits; a refreshed saved-store list mid-trip does not reorder. With a store chosen, the first
  tick of each section is noted in memory (this covers purchase-window ticks too). On exit, if
  three or more sections were noted, the client sends the noted order. Next time that store is
  chosen and `suggested_order` differs from the order in use, a card offers "Use the order from
  your last trip?" with Use and Keep mine. Hand edit: a "Section order" sheet per store with up and
  down buttons (no drag). No tick timestamp is stored.
  Writes are field-specific `PATCH /api/shopping/stores` ops (Sol 2a WARN): `suggest {order}` sets
  only `suggested_order` and `suggested_at`; `set_order {order, rev}` sets only `aisle_order` and
  answers 409 when `rev` is stale; `accept_suggestion {suggestedAt}` and
  `dismiss_suggestion {suggestedAt}` act only when the stored `suggested_at` equals the one the
  card showed, so a late tap never clears a newer suggestion.
- **D5. S8 shop by store.** With one or more saved stores, the list header shows a segmented
  toggle By aisle · By store (component state, default By aisle). A line's overflow gets
  "Store" with the saved stores and "No store"; the choice goes through the line PATCH as
  `storePlaceId`, which the server accepts only if it is a saved store of the account or null.
  By store: one group per saved store with lines, in store name order, each grouped by that store's
  walk order; then "No store". Aisle chips follow the visible groups.
- **D6. Migration B (recalls), one file, applied before its code.** `food_recalls`:
  `recall_number text primary key`, `gtin14 text[]` (each 14 digits), `product_description`,
  `code_info` (the lot and date scope as FDA printed it), `reason`, `classification`, `status`,
  `recalling_firm`, `report_date date`, `fetched_at`. Shared public data: RLS on, `select` for
  `authenticated`, writes for the service role only. GIN index on `gtin14`. Down file, backup list.
- **D7. S9 fetch.** `GET /api/cron/food-recalls`, daily in `vercel.json`, `CRON_SECRET` check.
  It fetches `api.fda.gov/food/enforcement.json` by `report_date` since the newest stored report
  date less 60 days (FDA corrects and reclassifies older reports; first run: the last 365 days,
  paged, at most 5,000 records), extracts GTINs, and upserts (a re-read record replaces its row).
  No key, no cost. A failed fetch logs and changes nothing. Records with no GTIN are stored with an
  empty array.
  `extractGtins` is tightened first (Sol 2a BLOCK: `UPC 036000291452 2701` gave `00360002914522`,
  a code no label printed): after a UPC/GTIN/EAN label, one code is a digit run whose groups are
  joined only by single spaces or hyphens; it is read only when its total digit count is exactly
  8, 12, 13 or 14 and the check digit is valid. A longer or shorter run is rejected, never cut to a
  prefix. The fixture gains the joined-run case and a valid grouped form.
- **D8. S9 match.** `GET /api/shopping/recalls?periodId=` for the current account: the period is
  owner-checked; it reads that period's live lines and the account's pantry rows. A row resolves to
  a catalog food only when its identity is consistent (Sol 2a BLOCK): a `catalogFoodRevisionId`
  alone resolves through the revision; a `foodRefId` alone only when it is a catalog ref; when both
  are present they must name the same `catalog_food_id`; any conflict, a user food or a bundled
  food resolves to nothing. It reads that food's GTINs from `catalog_barcodes` and keeps only foods
  with exactly one distinct GTIN. A row is matched when that GTIN is in a report from the last 365
  days. Response: `{ periodId, alerts: [{ kind: "line" | "pantry", id, recallNumber, reason,
  classification, status, codeInfo, reportDate, link }] }`, where the link is the openFDA record
  query for that recall number. A failed read returns 503; the client shows nothing then, and no
  copy anywhere says a list or pantry is recall-free. `brand_and_name` notes stay unused.
- **D9. S9 UI.** openFDA says the enforcement feed is not an alert service and a GTIN does not
  give the lot (Sol 2a BLOCK). So a matched list line or pantry row shows a warning tag "Recall
  report", never "Recalled", and, in its disclosure: "An FDA enforcement report names this
  product. Check the lot and date on your package.", the FDA scope text (`codeInfo`), the reason,
  "Class I/II/III", the report status and date, and "FDA record". The client reads it on Shopping
  mount, after a list rebuild, and when the set of line or pantry identities changes; it drops an
  answer whose `periodId` or account is no longer the one on screen.
- **D10. R5 cook mode.** A Cook button in the recipe details actions (Foods › Recipes carousel and
  the recipe result card) and on an accepted recipe meal on Today. Amounts: opened from an
  accepted meal, that selection's own `ingredientSnapshot` (by selection id, Sol 2a WARN: one
  revision can sit in two slots of a day at different fractions); opened from a recipe view, the
  snapshot only when exactly one accepted selection of that revision exists for the viewed date,
  else one serving, computed by a small helper exported from the existing serving adapter with the
  same formula (`quantity × fraction ÷ servings`), so there is one scaling rule. The view: a portal
  dialog like Shop mode (full screen, Escape and Close leave, body scroll locked), an ingredients
  page, then one step per page with Back and Next and "Step n of m". Timers: a step whose text names
  `N minute(s)`, `N to M minutes`, `N hour(s)` gets "Start N min timer" (a range uses the lower
  bound and shows the range); a running timer shows the time left and a done state, and runs while
  the dialog is open. No duration is invented; a step with none has no timer. The wake lock hook
  moves from Shop mode to a shared hook used by both; "unsupported" shows "Your screen may lock".
  R6 swaps made in the recipe view carry into Cook only after D11's re-check passes.
- **D11. R6 swap.** `POST /api/recipes/[id]/swaps` `{ revisionId, seq, applied: [{seq, foodRefId}] }`:
  the server runs `candidateFoods`; `409 rules_changed`, `409 rule_review_required` or `503`
  returns `{ candidates: [], reason }`. Candidates are admitted food refs with usable nutrition
  whose main macro (by kcal share) matches the ingredient's, not the ingredient itself, ordered by
  substitute-graph strength when both keys map into the graph, then by macro closeness per gram;
  the graph orders, never adds. Whole-dish rules (Sol 2a BLOCK): for an account with a plate rule
  (today `checkPlateRules`, kosher meat and dairy), each candidate is checked with the recipe's
  other lines and every swap already applied; a candidate whose dish verdict is not `ok`,
  `unproven` included, is withheld. At most 6 are returned, each with name, per-gram macros and
  the rules token the admission ran under. The client shows them only when `freshAdmission` says
  that token is current. Picking one calls the route again with the new `applied` set and keeps
  the swap only when the same food comes back under a current token; a failed or stale re-check,
  an account change or a token change clears every swap. The same re-check runs when Cook opens
  with swaps. A swap keeps the ingredient's grams; macros are recomputed from the candidate. Cost
  (Sol 2a WARN): with the price book off or unreadable, no cost is shown, as today; "Partial" only
  after a successful price read with incomplete coverage. Swaps are view state in the recipe
  details and Cook; they are not saved to the plan or the list (an accepted plan keeps its
  snapshot). Reset restores the recipe.
- **D12. R8 batch prep.** A pure module picks sets of two or three eligible recipes (one `limit: 64`
  fetch, as cook-from-have) that share the most perishable ingredients. Perishable = an
  ingredient whose section is Produce, Meat and seafood, Dairy and eggs or Bakery. Ties: fewer
  total minutes, then server order. Up to three sets shown on Plan. Each shows the shared
  perishables, a prep order (longest total time first, with each recipe's active minutes when
  known, "time not given" otherwise) and the planner's existing words, not a storage claim (Sol 2a
  WARN): "Plans reuse a prepared batch for at most three days. Follow each recipe's storage
  instructions." "Add missing to list" reuses the cook-from-have action. Fewer than two eligible
  recipes or no shared perishable: "No batch found for your current recipes."
- **D13. Size.** No file over 400 lines grows past it; new modules stay small.

## Testing Decisions

- Test behaviour through routes, components and pure modules, never private helpers.
- Done check (roadmap): saved stores survive sign-out and a second device; the learned walk order is
  only a suggestion; recall alerts fire on exact GTIN-14 matches and on no fuzzy match (fixture
  test); Cook scales amounts to the accepted serving; every swap passes D4 admission under the
  current rule versions, and a failed rule read offers no swap.
- S6: route tests for list, upsert, delete and cross-account denial (tenancy matrix); a DB test
  that the signed-in user cannot write `user_stores` directly, that two concurrent inserts at 11
  stores leave 12, and that a line cannot name another owner's or an unsaved store; a client test
  that two fresh clients for one account read the same stores (the "second device"); the import
  inserts only, never overwrites or revives, and removes the key only after a 200.
- S7: `groupByAisle` with no order is byte-identical to today; with an order, sections follow it.
  Shop mode does not reorder after a tick or after a saved-store refresh, and its store menu shows
  with pricing off; the suggestion card appears only when the order differs; Keep mine clears it;
  Use copies it; a stale `set_order` rev gets 409; accept or dismiss with an old `suggestedAt`
  changes nothing.
- S8: a line PATCH with another account's store or an unsaved store is rejected; By store groups
  and the No store group; By aisle is unchanged.
- S9 negatives first: a brand-and-name-only match, a food with two GTINs, a bundled food, a user
  food, a row whose `foodRefId` and revision name different catalog foods, a GTIN in an unlabelled
  digit run, `UPC 036000291452 2701`, and a report older than 365 days raise no match; then an exact
  match raises one with reason, class, scope text and link, under "Recall report", and no copy
  matches /\bRecalled\b|no recalls|recall-free/i. The fetch test uses the stored openFDA fixture;
  a failed fetch writes nothing.
- R5: amounts from the accepted snapshot by selection id; two selections of one revision on a date
  fall back to one serving in the recipe view; timer parsing for each phrase and none for a step
  with no time; the wake-lock fallback line.
- R6: candidates only from the admitted set (a blocked and an unverified food never appear);
  409 and 503 return none; a stale token shows none; for a kosher account, butter is withheld from
  a chicken recipe and any candidate is withheld when a line's meat or dairy evidence is unknown;
  a pick whose re-check fails is not kept; macros recompute; no cost with pricing off; Reset restores.
- R8: a fixture where two recipes share spinach and chicken pairs them; no shared perishable gives
  the empty message; ordering by total time.
- Prior art: `tests/shopping/aisle-overrides-route.test.ts`, `tests/migrations/shopping-price-book-db.test.ts`,
  `tests/shopping/recall-match.test.ts`, `tests/foods/rules-freshness.test.ts`,
  `tests/shopping/cook-from-have.test.ts`, `components/shopping/StoreMap.test.tsx`.

## Out of Scope

- Saving a swap into an accepted plan or the shopping list (`candidateRuleMark` marks a substituted
  snapshot line unchecked; that needs its own design).
- Per-food storage days, a GTIN on user or bundled foods, recall alerts on Today, push notices.
- Drag to reorder sections; sharing stores between accounts; turning on `PRICE_BOOK_ENABLED`.

## Further Notes

- Three PRs: stores (S6–S8, migration A), recalls (S9, migration B), cooking (R5, R6, R8, no
  migration). Each migration reaches production before its PR merges.
- The recall link is the openFDA API record for the recall number (FDA has no stable public page
  per recall number).
