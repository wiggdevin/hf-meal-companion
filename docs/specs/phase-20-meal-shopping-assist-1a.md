# Phase 20 (1a): Shop with real prices

Date: 2026-12-11. Revision 3 (GPT-6.2 Sol review applied). Owner: Devin.
Status: spec only. Nothing here is built. Base: `main` at 9b5c173. Every file:line citation in
§Further notes was checked against that commit.
Plan: `docs/plans/2026-12-11-meal-shopping-assist/` (07-roadmap Phase 1a: S1, S2, S3, B1, B2, R1).

```mermaid
flowchart LR
  T[Tick a line in Shop mode] --> P{Price it?}
  P -- skip --> L[List]
  P -- "$4.99 / 16 oz" --> Q[(user_price_quotes)]
  Q --> K[pickQuote]
  K --> S[priceList: known subtotal, unpriced count, total only when complete]
  K --> R[recipeServingCost: per serving and whole packages]
  S --> L
  R --> C[Recipe cards]
```

## Problem Statement

A person builds a shopping list from their meal plan and takes it to a store. Today the list is
grouped into 7 coarse aisles. "Protein" holds beans, eggs and tofu next to steak. Prepared foods
such as lasagna and pot pie fall into "Other". The person cannot move a line that sits in the wrong
section. In the store, rows are small, the screen locks, and the app never says what the trip
costs. The list view says "Store prices aren't available yet." The budget a person sets in the
build flow is never checked against anything, because no price source exists. Recipes show
nutrition but no cost, so the person cannot pick a cheaper meal.

## Solution

Four changes make the list a tool to shop with:

1. **Store sections (S1).** The list uses 12 sections that match a supermarket: Produce, Bread and
   bakery, Meat and seafood, Dairy and eggs, Grains, pasta and cereal, Pantry, Spices and
   condiments, Snacks, Drinks, Frozen, Household (non-food), Other.
2. **Move a line (S2).** The person can move a line to another section. The app remembers the
   choice for that food name on their account.
3. **Shop mode (S3).** One tap opens an in-store view. It has bigger rows, folds sections that are
   done, keeps the screen awake and shows the known running total.
4. **Prices and an honest budget (B1, B2, R1).** At check-off the person can type the shelf price,
   for example `$4.99 / 16 oz`, `$3.49 / lb` or `$0.89 each`. The app keeps each price per food,
   store and currency. The budget meter shows the known subtotal, how many lines are priced and
   how many are not, and what is in the cart so far. It says "Under budget" only when every plan
   line and every manual line is priced. Recipe cards show a cost per serving (cost of the grams
   eaten), with the whole-package cost shown apart from it.

## User Stories

### Sections (S1)

1. As a shopper, I want my list grouped into the sections a supermarket uses, so that I walk each
   part of the store once.
2. As a shopper, I want beans, lentils and peanut butter in Pantry, not in Meat and seafood, so
   that the section names mean what they say.
3. As a shopper, I want eggs in Dairy and eggs, so that I find them next to the milk.
4. As a shopper, I want ice cream, frozen yogurt and frozen meals in Frozen, so that cold items
   come last and stay cold.
5. As a shopper, I want bread, bagels and tortillas in Bread and bakery, and rice, oats and pasta
   in Grains, pasta and cereal, so that the two shelves are not mixed.
6. As a shopper, I want spices, sauces and condiments in their own section, so that small jars do
   not hide in Pantry.
7. As a shopper, I want chips, candy and cookies in Snacks, so that I can skip that aisle.
8. As a shopper, I want paper towels, dish soap and foil that I add by hand in Household
   (non-food), so that non-food items do not sit in Other.
9. As a shopper, I want the sections in a walking order (Produce first, Frozen and Household last),
   so that I do not double back.
10. As a person using the Foods tab, I want my Favored and Often eaten lists to use the same 12
    sections, so that the app groups food one way everywhere.
11. As a person with a food the app cannot place, I want it in Other, so that it still appears on
    my list.
12. As a person whose account food has role "protein" but no known family (a protein powder), I
    want it in Other and not in Meat and seafood, so that the app does not guess wrong.

### Move a line (S2)

13. As a shopper, I want to move a line to another section from the line's menu, so that my list
    matches my store.
14. As a shopper, I want the app to remember the section I picked for that food name, so that I set
    it once.
15. As a shopper, I want my choice to apply on my other devices, so that my phone and tablet agree.
16. As a shopper, I want "Broccoli, frozen" and "Broccoli, raw" to stay separate names, so that
    moving one to Frozen does not move the other.
17. As a shopper, I want to reset a moved food to its default section, so that I can undo a mistake.
18. As a shopper, I want the move to show at once and roll back with a clear message if the save
    fails, so that I know what the list really holds.
19. As a person on another account, I want my section choices to stay mine, so that nobody else
    reads or changes them.

### Shop mode (S3)

20. As a shopper, I want one button that opens Shop mode, so that I switch to a store view with one
    tap.
21. As a shopper, I want rows at least 56 px tall in Shop mode, so that I can tick them with one
    hand while I push a cart.
22. As a shopper, I want a section to fold when every line in it is ticked, so that only open
    sections take space.
23. As a shopper, I want the screen to stay awake in Shop mode, so that I do not unlock the phone at
    each shelf.
24. As a shopper whose browser cannot keep the screen awake, I want one quiet line saying so, so
    that I know why it locks.
25. As a shopper, I want to pick which store I am in (from the stores I picked in the build flow,
    or "No store"), so that the prices I type belong to that store.
26. As a shopper, I want the known running total and the amount in my cart at the top of Shop
    mode, so that I can see the cost while I shop.
27. As a shopper, I want a tick to save the same way it does today, so that Shop mode never loses a
    tick.
28. As a shopper, I want to leave Shop mode and return to the normal list, so that I can edit the
    list after the trip.
29. As a shopper on a monthly list, I want Shop mode to tick the current week's purchase window, as
    the list does today, so that a weekly shop does not tick the whole month.

### Price book (B1)

30. As a shopper, I want to type the shelf price when I tick a line, so that I record it at the
    moment I see it.
31. As a shopper, I want to choose how the price is given (a package such as `$4.99 / 16 oz`, a
    weight price such as `$3.49 / lb`, or a per-item price such as `$0.89 each`), so that I can
    copy the shelf label as printed.
32. As a shopper, I want the price field to open with my last price for this food at this store, so
    that a repeat shop takes one tap.
33. As a shopper, I want to skip the price, so that pricing never slows down a tick.
34. As a shopper with a weak signal, I want a price that fails to save never to undo a tick that
    saved, and the unsaved price to show "Not saved" with a Retry, so that I know which prices did
    not reach my account. (A tick itself still needs a connection, as every shopping edit does.)
35. As a shopper, I want a retried price saved once, never twice, so that a bad connection does not
    double my prices.
36. As a shopper, I want to delete a price I typed wrong, so that a typo does not price my lists.
37. As a shopper, I want a price older than 30 days shown as stale and left out of totals, so that
    old prices do not mislead me.
38. As a shopper, I want the price from the store I am in to win over a price from another store,
    so that the total fits where I shop.
39. As a shopper, I want the app to say which store and date a price came from, so that I can judge
    it.
40. As a shopper with no currency set on my list, I want the price row to ask me for one once and
    save it on the list, so that a price is never stored in a guessed currency.
41. As a person on another account, I want my prices to stay private, so that nobody sees where I
    shop or what I pay.

### Honest budget meter (B2)

42. As a person with a budget, I want to see the known subtotal and "11 of 14 priced", so that I
    know how much of the cost is known.
43. As a person with a budget, I want "Under budget" only when every plan line and every manual line
    is priced, so that the app never claims what it does not know.
44. As a person with a budget, I want "Over budget by at least $6.20" when the priced lines alone
    already pass my budget, so that I learn early.
45. As a person, I want the lines I added by hand counted in the total and in the unpriced count, so
    that the total covers my whole trip.
46. As a person, I want to see what is in the cart so far, so that I can stop adding when I reach my
    limit.
47. As a person on a monthly list, I want each weekly purchase window priced by itself, so that the
    total matches the packages I buy each week.
48. As a person, I want the list, the plan preview and the plan's notes to say the same thing about
    my budget, so that the screens do not contradict each other.
49. As a person whose list has no budget, I want the known subtotal without a budget verdict, so
    that I still see the cost.

### Cost per serving (R1)

50. As a person choosing a recipe, I want `$3.40 / serving` on the card when every required
    ingredient is priced, so that I can compare meals by cost.
51. As a person, I want "Partial: 4 of 5 priced" when some ingredients have no price, so that a
    partial number is never shown as the cost.
52. As a person, I want "Price unknown" when no ingredient is priced, so that the card does not
    show a misleading zero.
53. As a person, I want the cost of the whole packages I would buy shown apart from the cost per
    serving, so that I understand why the checkout total is higher.
54. As a person, I want recipe costs in the currency of my newest list, so that they match my
    shopping.

## Implementation Decisions

### Seams (chosen; the owner may veto)

One pure pricing module is the main seam for B1, B2 and R1. Its three functions are `pickQuote`,
`priceList` and `recipeServingCost`. The aisle module stays the seam for S1 and S2. Everything else
is route, UI or SQL around those two.

### D1. The planner does not see prices in 1a

- The planner and `aggregateShopping` do not change in 1a. The server's plan call keeps passing no
  quotes, so the cost penalty stays off and the planner's price block stays empty, exactly as
  today. B6 (Release 2b) decides when quotes reach the planner and folds its price block into
  `priceList`.
- `priceList` is a new function beside them. It prices a saved or previewed list from its lines,
  windows and quotes. The list, Shop mode, the preview's budget line and the recipe cost use it.
- With `PRICE_BOOK_ENABLED` on, the preview response drops the planner's two budget notes
  ("Price coverage is incomplete…" and "Estimated checkout cost exceeds…") and the planner's
  per-line price reasons (`price.unknownReasons`, which the accept step also adds to its
  informational issues), and shows the `priceList` budget line and reasons in their place, so the preview, the list and Shop mode use one
  copy function. With the flag off, the preview is byte-identical to today.

### D2. Store identity in 1a

- `store_id` is the place id the places search already returns (`<osm type>/<osm id>`, stable
  across searches). `store_name` is a snapshot of the name at entry. Both may be null
  ("No store").
- The build flow keeps the picked stores on the device by name only today. 1a changes that saved
  entry to `{ id, name }` pairs. An old name-only entry still shows, but prices typed under it are
  saved with no store until the person picks the store again. Saved stores on the account (S6)
  stay Release 2a.
- Shop mode holds the current store for the session. Price entry stamps it on the quote, and Shop
  mode's meter prices with that store first.
- Every other surface (the list outside Shop mode, the preview, accept, recipe cost) is
  store-neutral: it passes no store, so the newest fresh quote from any store wins. The meter says
  which: "at <store>" in Shop mode, "any store" elsewhere. The same inputs give the same numbers
  on the server and the phone.
- S6 maps the same place ids onto account rows later, so 1a quotes keep their store.

### D3. The quote and its pick

The type shape below records the decision; the names are not final.

```ts
type QuoteBasis = "package" | "per_weight" | "each";
type PriceQuote = {
  id: string;
  key: string;                 // identityKey(identity), or "name:" + normalized name (D4)
  storeId: string | null; storeName: string | null;
  basis: QuoteBasis;
  amount: number;              // > 0, in `currency`
  quantity: number; unit: PriceUnit; // as typed, for the prefill
  gramsPerUnit: number | null; // package: package grams; per_weight: grams per unit (lb = 453.592);
                               // each: null (item grams come from the food, D5)
  currency: string;            // ISO 4217, upper case
  source: "manual" | "receipt" | "api" | "crowd"; // 1a writes "manual" only
  observedAt: string; createdAt: string;
};
type PriceUnit = "g" | "kg" | "oz" | "lb" | "ml" | "l" | "fl_oz" | "each";
// Valid pairs: package → any unit but each; per_weight → g, kg, oz, lb; each → each.
```

`pickQuote(quotes, { key, currency, storeId, asOf, itemGrams })` returns one quote or null, by this
rule. `itemGrams` is the line's item weight (D5) or null. The item-weight and volume lookups are
pure functions over the bundled `FOOD_DB`, shared by the server and the phone, so both convert the
same way.

1. Keep a quote only if `key` and `currency` match, `amount > 0`, `source` is set, and
   `observedAt` is no more than 30 days before `asOf`. An older quote is stale. It is reported for
   display and never used for a total.
2. Keep a quote only if it is compatible: a package or per-weight quote with `gramsPerUnit > 0`, an
   each quote when `itemGrams` is set, or any quote for a manual line without grams (D5).
3. When `storeId` is given, take that store's quotes if any remain. Otherwise take every store's.
4. Order by newest `observedAt`, then newest `createdAt`, then lowest `id`. Take the first.

Quotes match on currency only. The existing `locale` match is dropped, because a store's locale is
formatting, not price.

### D4. Keys

- A line with a purchase identity keys its quote by `identityKey`. A line without one (most manual
  lines) keys by `name:` plus its normalized full name: accents folded, lower case, whitespace
  collapsed. Unlike the base-name key used for Favored and Avoid marks, this keeps the text after
  a comma, so "Broccoli, frozen" and "Broccoli, raw" stay apart.
- S2 section overrides key by the same normalized full name.

### D5. What a price costs on a line

- Net grams for a line are `buyGrams` when set. Otherwise they are `max(0, needGrams −
  confirmedStockGrams)`. Saved lines usually have `buyGrams` null, because no package size reached
  the planner.
- A plan line is priceable only when its purchase conversion is `known` and its net grams are
  known. This is today's rule, and it stays. A plan line whose net grams are unknown is required
  and unpriced, never left out.
- Package price: `packageCount(net, gramsPerUnit) × amount`, which reuses today's whole-package
  rounding.
- Weight price: `net / gramsPerUnit × amount`. Loose produce and meat are bought by exact weight.
- Each price: needs the food's item weight. This comes from a `FOOD_DB` portion whose label
  counts exactly one item ("1 medium", "1 large", "1 small", "1 whole", "1 piece", "1 fillet").
  "1 medium" wins, then the listed order. The default portion is often "1 cup", so the default
  flag is not used. Cost is `packageCount(net, itemGrams) × amount`. Without an item weight the line stays unpriced
  with the reason "Priced per item, item weight unknown."
- Price entry takes g, kg, oz, lb, ml, l, fl oz and each. Mass units convert to grams. A volume
  unit converts only through the food's own `FOOD_DB` volume portion (a cup, tablespoon, teaspoon,
  fl oz or ml portion with grams). When there is none, the quote is stored but cannot price a gram
  line ("Priced by volume, weight unknown"). Milk, juice and oil have such portions.
- A manual line is the one exception to the conversion rule. Manual lines are saved with null
  grams and conversion `unknown`. Such a line costs `amount` of its quote, whatever the basis: the
  price typed is the price for that line, and the price row says so.
- Monthly lists: a plan line with purchase windows is priced window by window. Each window's net
  grams follow the same rule. The line is priced only when every window that needs buying is
  priced; its known amount is the sum of the priced windows either way. A window is in the cart
  when it is ticked.

### D6. The list price summary

```ts
type PriceSummary = {
  currency: string | null;
  requiredLines: number;       // every plan line not known to need 0 g (unknown counts),
                               // plus every manual line
  pricedLines: number;
  unpricedLines: number;
  manualLines: number;
  knownSubtotal: number;       // sum of priced lines; never null, 0 with none priced
  estimatedCheckoutAmount: number | null; // only when every required line is priced
  inCartAmount: number;        // priced lines (or windows) already ticked
  budgetAmount: number | null;
  budgetMet: boolean | null;   // only when complete and a budget is set
  overBudgetAtLeast: number | null; // knownSubtotal − budget, when already over and incomplete
  staleLines: number;          // lines whose only matching quotes are stale
  unknownReasons: string[];
  readComplete: boolean;       // false when the list read was partial: nothing is complete then
  lineCost: Record<string, { amount: number | null; knownAmount: number; quoteId: string | null;
    stale: boolean; windows?: Record<string, { amount: number | null; quoteId: string | null }> }>;
};
```

`priceList({ period, lines, windows, quotes, storeId, asOf, readComplete })` returns it. A list
with no currency prices nothing. Its reason is "Set a currency to price this list." The list read
pages its lines and windows with the paged-read helpers (today it reads them in one unpaged
select) and passes `readComplete: false` after any failed or short page, so a cut-off read never
shows a complete total or "Under budget".

The meter has these states, and one copy function writes the words:

| State | Words (draft) |
|---|---|
| No currency | Set a currency to see prices. |
| No budget, some priced | Known so far $X · 11 of 14 priced |
| Budget, all priced, under | $X of $B · Under budget |
| Budget, all priced, over | $X of $B · Over budget by $Y |
| Budget, partial, known already over | Over budget by at least $Y · 11 of 14 priced |
| Budget, partial, not over | Known so far $X of $B · 3 not priced |
| In cart (any state, Shop mode) | In cart $Z |

### D7. Recipe cost (R1)

- `recipeServingCost(recipe, quotes, { identityFor, currency, asOf })` returns:
  `{ status: "priced" | "partial" | "unknown"; perServing: number | null; wholePackages: number |
  null; pricedIngredients: number; requiredIngredients: number }`.
- Only required ingredients count. Each required ingredient needs an identity, a `known`
  conversion and a quote (D3, with no store, so every store's newest quote can win).
- `perServing` = Σ (purchaseGrams ÷ servings) × unit price. This is the cost of the grams eaten,
  with no package rounding. Unit price is `amount ÷ gramsPerUnit` for package and weight quotes,
  and `amount ÷ itemGrams` for each quotes.
- `wholePackages`: group the required ingredients by purchase identity and sum their
  `purchaseGrams` first, as the shopping list does, then take the D5 cost of each group. It is the
  checkout cost of cooking the recipe once, shown apart.
- Both numbers appear only when `status` is `priced`. Partial shows "Partial: 4 of 5 priced", and
  zero priced shows "Price unknown".
- The server computes it in the recipe catalog read for accounts with Shopping access and the
  price-book flag. The plan builder's private ingredient → identity rule moves to a shared module
  so the recipe read and the plan use one rule. Currency is the currency of the first period with
  one, in the order the list picker uses (start date newest first, then last updated, then id). With none, every recipe shows "Price unknown". `asOf` is the
  account day (`lib/server/account-day.ts` rule).

### D8. Sections (S1)

- The section ids are stored values from 1a on (S2 stores them), so a later change renames labels
  only. Ids and labels, in walking order:

| id | label |
|---|---|
| produce | Produce |
| bakery | Bread and bakery |
| protein | Meat and seafood |
| dairy_eggs | Dairy and eggs |
| grains | Grains, pasta and cereal |
| pantry | Pantry |
| spices_condiments | Spices and condiments |
| snacks | Snacks |
| drinks | Drinks |
| frozen | Frozen |
| household | Household (non-food) |
| other | Other |

  The plan listed "Grains and bread" next to a new Bakery section. Bread moves to Bakery and the
  grains label changes so that the two do not overlap. This is the one change from the plan's list.
- `aisleOf` rules, in order:
  0. the account's override for the line's normalized full name (S2);
  1. a curated section table keyed by `FOOD_DB` id, which covers all 523 rows (by bundled id, else
     by exact `FOOD_DB` name);
  2. a short household keyword list (paper towel, toilet paper, dish soap, detergent, foil, plastic
     wrap, trash bag, sponge, napkin) for lines typed by hand;
  3. the existing curated meal family, through a family → section table that covers every family;
  4. the stored role: carb → grains, fat → pantry, protein → other (a role alone does not say
     meat);
  5. other.
- The curated table is data, made once by a script from `category`, the SR food group and the
  name, then corrected by hand. It is checked in with a test that every `FOOD_DB` id has exactly
  one valid section. A prepared dish a supermarket sells frozen (pizza, nuggets, burritos, egg
  rolls, breaded shrimp, onion rings, fries, mozzarella sticks) goes to Frozen. A dish sold only
  made to order (fast-food sandwiches, takeout entrées) stays Other. The `FOOD_DB` has 36 Fast
  Foods and Restaurant Foods rows; about 20 of them are made-to-order only. The table may leave at
  most 26 rows in Other, so the 95 % check passes with a margin of about 6 rows.
- `aisleOf` takes an optional overrides map. Callers without one (Foods lists) keep working.
  `Aisle`, `AISLES`, `aisleLabel`, `aisleRank` and `groupByAisle` keep their names and shapes.
- S1 is not behind the shopping pilot: the Foods lists use the same function, so every account
  sees the new sections.

### D9. Overrides (S2)

- Table `user_aisle_overrides`: `user_id uuid not null` (references `auth.users`, cascade on
  delete), `name_key text not null` (1–200), `section text not null` (checked against the 12 ids),
  `updated_at timestamptz not null default now()`. Primary key `(user_id, name_key)`, which is also
  its backup key. RLS is owner-only for every operation, like `shopping_lines`. The Shopping flag
  gates the routes, not the table, as for every shopping table today: an override only orders the
  person's own list.
- `GET /api/shopping/aisles` returns the account's overrides. `PUT` takes `{ nameKey, section }`
  and upserts. `DELETE` takes `{ nameKey }` and resets. These are online writes, like every
  shopping edit (`docs/features.md`). A failed write rolls the move back and shows an error.
- Only Shopping surfaces read overrides in 1a: the list, Shop mode and the pick list. The Foods
  lists keep the defaults.

### D10. Price book storage and API (B1)

- Table `user_price_quotes` (backup key `id`): `id uuid primary key default gen_random_uuid()`,
  `user_id uuid not null` (references `auth.users`, cascade on delete), `request_id uuid not null`,
  `request_fingerprint text not null`, `deleted_at timestamptz` null; every column below is
  `not null` unless it says null: `food_key text` (1–400), `name text` (1–160), `store_id text` null (1–200), `store_name
  text` null (1–120), `basis` (package | per_weight | each), `amount numeric` (> 0, ≤ 100000),
  `quantity numeric > 0` and `unit` (g | kg | oz | lb | ml | l | fl_oz | each) as typed,
  `grams_per_unit numeric` null (> 0), `currency` (`^[A-Z]{3}$`), `source` (manual | receipt | api |
  crowd, default manual), `observed_at`, `created_at`. The route refuses an `observed_at` more than
  10 minutes ahead; a check constraint cannot read the clock.
  `unique (user_id, request_id)`. Index `(user_id, food_key, observed_at desc)`.
- Access: RLS lets the owner select their own rows. `authenticated` has no insert, update or
  delete grant, like `shopping_purchase_windows`. Writes go through two service-role functions
  (record a quote, delete a quote) that the routes call with the session user's id after the
  Shopping and price-book checks. So the flags gate the data, the function sets
  `source = 'manual'`, and no client can claim a receipt, API or crowd source. There is no update:
  a new price is a new row.
- Delete is soft (`deleted_at`), so the request id stays used: a late retry of a deleted price
  answers 200 with the deleted quote and never brings it back. A repeated `requestId` with a
  different body answers 409, by the same fingerprint check shopping line creation uses.
- `GET /api/shopping/prices` returns the account's quotes observed in the last 90 days, read
  through the paged-read helpers, never a capped partial set. `POST` takes `{ requestId, key, name,
  storeId?, storeName?, basis, amount, quantity, unit, currency, observedAt? }`. It answers 201 with
  the quote, or 200 with the existing quote for a repeated `requestId`. `DELETE /api/shopping/prices/:id`
  deletes one. Validation is strict zod, matching the SQL checks.
- All shopping-price and aisle routes answer 404 `recipe_pilot_unavailable` without Shopping
  access. The price routes also answer 404 `price_book_unavailable` while `PRICE_BOOK_ENABLED` is
  off. They use the shared limiter (60/min per account), and every response is no-store.
- The phone computes `priceList` from the lines and the quotes it read. It recomputes after each
  quote saves. The preview and accept responses carry the same store-neutral summary, computed on
  the server.
- Quotes, overrides and every unsaved price row belong to one account. The phone clears them, and
  drops any pending retry, when the signed-in account changes, through the account binding the
  shopping client already uses.
  The new price fields are optional in the preview contract, so an older phone ignores them.

### D11. Shop mode (S3)

- A "Shop" button in the list header opens a full-height view of the same list. A weekly list,
  and every manual line, ticks through the existing tick queue, unchanged. A monthly list's plan
  lines tick their purchase window through the existing window update, unchanged: the window whose
  dates hold today, else the earliest window not yet ticked. A plan line with no window falls back
  to the line tick.
- Each row keeps its rule mark ("Not verified" and the other tags), as the list does.
- After a tick (never before it, and never blocking it) an inline price row opens under the
  line. It has the amount, the quantity and unit, and the basis, prefilled from the newest quote
  for this key and store. Save or Skip closes it. A failed save marks the row "Not saved · Retry"
  and keeps the typed value while the page is open. The retry reuses the `requestId`.
- A durable offline price queue is out of 1a. It would be new sync design. Shopping edits stay
  online writes, as `docs/features.md` says, and the "Not saved" state makes a lost price visible.
- The Screen Wake Lock is taken on entry, taken again when the page becomes visible, and released
  on exit. Where it is unsupported, one quiet line says the screen may lock.
- Rows are at least 56 px tall. A section whose open lines are all ticked folds into a one-line
  "Produce · done" row that opens on tap. A section does not fold while a price row or a
  "Not saved" retry is open in it.
- When the list has no currency, the price row first asks for one and saves it on the list
  through the existing list update. The build flow's Budget step also keeps a chosen currency
  when the budget is left blank (today a blank budget drops both).
- The meter (D6) sits at the top, with the in-cart amount.

### D12. Flags, rollout and data lifecycle

- Shopping stays behind `RECIPE_PLANNING_USER_IDS`. B1, B2 and R1 (price entry, the meter's price
  words, recipe cost) also need `PRICE_BOOK_ENABLED`. With it off, the list keeps "Store prices
  aren't available yet.", the preview keeps its current words, and recipe cards show no cost.
  S1 ships to everyone. S2 and S3 ship with Shopping.
- One migration with a fresh timestamp later than the newest on `main` when it is built (today
  `20270110140000`). Check open PRs for a clash first. It ships with its down file in
  `supabase/migrations/down/`, like the others. **It must be applied to production before the code
  merges.**
- Both tables join the backup table list. Account deletion cascades from `auth.users`. The account
  export carries no shopping table today, so it does not carry these two either; adding shopping
  to the export is one follow-up for all shopping tables. A `docs/code-map.md` row names the
  tables, routes, flag and deploy order.

## Testing Decisions

- **What a good test is here:** it drives a public function or route with real inputs and checks
  what a person would see: totals, counts, the chosen quote, the section, a refused write. It
  never checks private helpers, render internals or call order.
- **Price module (main seam, unit):**
  - `pickQuote`: same store wins; with no same-store quote, any store's newest wins; 30-day
    staleness at the boundary (day 30 used, day 31 stale); zero or negative amounts and
    incompatible quotes refused; ties broken by `createdAt`, then `id`, with the same answer for
    every input order.
  - `priceList`:
    - an unpriced plan line, and separately an unpriced manual line, keeps
      `estimatedCheckoutAmount` and `budgetMet` null while `knownSubtotal` is exact;
    - a plan line with unknown grams counts as required and unpriced;
    - with every line priced by package quotes, the total equals Σ packageCount × amount, and
      `budgetMet` is right on both sides of the budget and at equality;
    - a gram-less manual line costs its quote's amount;
    - a monthly line with one unpriced window is unpriced, and its known amount is the priced
      windows' sum;
    - `readComplete: false` never gives a total or a budget verdict;
    - `overBudgetAtLeast` is set only when the subtotal already passes the budget;
    - a monthly list priced per window differs from pricing the whole period at once, using
      `purchase-windows-a` style fixtures;
    - weight, each and volume quotes price or refuse as D5 says;
    - `inCartAmount` counts ticked lines and windows only;
    - a list with no currency prices nothing.
  - `recipeServingCost`: `perServing` and `wholePackages` differ on a recipe whose package is
    larger than one batch needs; one food used twice in a recipe is rounded to packages once;
    partial and unknown states; optional ingredients ignored.
  - Prior art: `tests/shopping/aggregate.test.ts`, `tests/shopping/purchase-windows-a.test.ts`.
- **Planner guard:** the existing planner and aggregate tests pass unchanged. A route test checks
  that the server's plan call passes no quotes even when the account has some, and that with the
  flag off the preview body is identical to a fixture taken before the change. Prior art:
  `tests/shopping/planner.test.ts`.
- **Sections (unit):**
  - every `FOOD_DB` id has one valid section;
  - at least 95 % of the 523 rows are outside Other;
  - a checked-in, hand-labelled sample of 100 rows, picked with a fixed seed, is at least 95 %
    correct. Each sampled row lists one or two acceptable sections, labelled without looking at
    the table, and the owner reviews the labels before merge;
  - the household keywords, the family table (every family covered) and the role rule;
  - an override beats every default;
  - "Broccoli, frozen" and "Broccoli, raw" keep separate overrides.
  - Prior art: `tests/foods/aisle.test.ts`.
- **RLS (integration, local Supabase):** another account cannot select, insert, update or delete
  rows in either table; an authenticated client cannot insert, update or delete a price quote at
  all, even its own; the quote write functions refuse `authenticated` and run only as
  `service_role`.
  Prior art: `tests/rls/cross-user.test.ts`.
- **Routes:** validation (units, basis and unit pairs, currency, amount bounds, future
  `observedAt`); idempotent `requestId`, 409 on a reused id with another body, and a retry after a
  delete that does not bring the price back; 404 without Shopping access or with the flag off; no-store headers. Prior art:
  `tests/shopping/rule-marks-routes.test.ts`.
- **UI (component):** in Shop mode a tick saves even when the price row is open, is skipped or
  fails; a failed price shows "Not saved · Retry"; a done section folds, but not while a price row
  is open in it; a monthly list ticks the current week's window; rule marks show in Shop mode;
  switching account clears quotes and pending retries; moving a line rolls back on a failed save. Prior art: `tests/shopping/pick-list.test.tsx`,
  `tests/shopping/rule-mark-ui.test.tsx`.
- **Done check (the roadmap's, plus the repo's Mac rule):** the unit and RLS checks above;
  `pnpm lint`, `pnpm exec tsc --noEmit`, one local `pnpm test` before the PR, and CI pass. Then a 390 px smoke: build a 7-day
  list with a budget, add a manual line, price items at check-off in Shop mode, reload, and see
  the same known subtotal and unpriced count.

## Out of Scope

- Sub-section tabs, section jump chips, saved stores, per-store walk order, shop by store, recall
  alerts and the household list (S4–S10).
- Protein per dollar, pantry savings, receipt scan, the budget-aware planner and cheaper swap,
  store comparison, spend history, the Kroger API, crowd prices and cart handoff (B3–B11). The
  schema accepts the later `source` values, and the API refuses them.
- Feeding quotes to the planner. The cost penalty stays off until B6.
- A durable offline price queue; editing a quote in place (type it again, or delete it).
- Currency conversion, tax, deposits, loyalty or sale prices, and unit-price comparison between
  package sizes.
- Every recipe item after R1 (R2–R11), social and accolades.

## Further Notes

**Current state at 9b5c173 (verified):**
- `lib/shopping/aggregate.ts`:
  - `PriceQuote` (17–20) has no store field.
  - Package size falls back to the first priced package (171–173).
  - `required` counts plan lines only (193).
  - The quote is the first match by `.find` (203–206), with `amount >= 0` allowed.
  - The partial amount is dropped when incomplete (213–221).
- `lib/shopping/planner.ts`:
  - The cost penalty is 152–153.
  - The baseline and trial prices are 243–262.
  - The two budget notes are 331–335.
- `lib/server/recipe-plan.ts:406–409` passes `pantry`, `existingLines` and `identityFor` but no
  `prices`, so `estimatedCheckoutAmount` is null for every account today.
- Price copy today:
  - `components/ShoppingView.tsx:225`: "Store prices aren't available yet.";
  - `components/ShoppingPreview.tsx:127–132`: "Prices aren't available yet (n of m items
    priced)…".
- `lib/foods/aisle.ts`:
  - 7 aisles.
  - `CATEGORY_AISLE` maps `meal` to other and `protein` to protein.
  - Rule 2 sends any `mealFamily` to protein; rule 3 sends role protein to protein.
  - Its callers are `ShoppingList.tsx`, `PickList.tsx`, `pick-sources.ts`, `PreferredList.tsx` and
    `EatenOften.tsx`.
- `lib/food-db.json`: 523 rows.
  - Categories: vegetable 98, protein 93, carb 90, meal 52, fat 47, fruit 44, sweet 30, dairy 28,
    drink 25, condiment 10, dairy-free 5, supplement 1.
  - Today 471 rows (90.1 %) fall outside Other.
  - `flags` hold only gluten, dairy and apple, so there is no frozen or bakery signal in the data.
- `PlaceStore` (`lib/shopping/contracts.ts:38`) has an `id` built as `<osm type>/<osm id>`
  (`lib/server/places.ts:322`). The build flow keeps picked stores in `localStorage` by name only
  (`components/shopping/build/StepStores.tsx:38–50`).
- 36 `FOOD_DB` rows have SR group Fast Foods or Restaurant Foods (34 `meal`, 1 `carb`, 1
  `vegetable`).
- `RecipeIngredient.required` is a boolean (`lib/recipe-catalog/types.ts:30`). Recipe cards read
  `GET /api/recipes` through `lib/recipe-catalog-client.ts:40`.
- The account export reads no shopping table; the backup does.
- `getPeriod` reads lines and windows in one unpaged select each (`lib/shopping/repository.ts:122–128`).
- A failed weekly tick rolls back (`components/ShoppingList.tsx:93–110`); monthly ticks go through
  `ShoppingPurchaseWindowCard` and the window update (`components/ShoppingView.tsx:152–159`).
- Manual lines are created with null grams and conversion `unknown` (`lib/shopping-client.ts:134–140`).
- A blank budget drops the chosen currency (`components/shopping/build/StepBudget.tsx:31–37`).
- Saved shopping lines usually carry `buyGrams` null, because `packageBuyGrams` returns null with
  no package size (`aggregate.ts:64–67`).
- Shopping RLS pattern: `supabase/migrations/20261127090000_recipe_catalog_shopping.sql:414–425`.
- Backup list: `lib/server/backup-tables.ts:58–59`.

**Risks:**
- Coverage: lines with an `estimated` conversion stay unpriced (D5), so many lists may never reach
  "complete". Measure the share of priced lines in the pilot before B6.
- Labelling bias: the person who builds the section table should not label the 100-row sample.
- Store signal: an in-store dead zone means unsaved prices. "Not saved · Retry" makes the loss
  visible. A durable queue is the named follow-up if the pilot shows real loss.

**Tracker:** this repo has no `docs/agents/issue-tracker.md`, so the spec is not published to a
tracker. Tickets come from `to-tickets` against this file.

**Review (Revision 3):** GPT-6.2 Sol reviewed Revision 2 (6 BLOCK, 11 WARN, 1 NIT). Each finding
was checked against the code at 9b5c173 and all 18 hold. Main changes: unknown-gram plan lines
count as unpriced; gram-less manual lines are an explicit exception; the period read is paged and
a partial read is never complete; a failed tick still rolls back (only a failed price never undoes
a saved tick); monthly Shop-mode ticks use the window update; quote writes go through service-role
functions so the flags gate the data; store-neutral totals outside Shop mode; soft-deleted quotes
keep their request id; currency can be set without a budget. No second review round was run.
