# Week planner: TypeScript search or OR-Tools (2026-12-28)

**Decision:** `planWeek` (`lib/meals/week.ts`) searches in TypeScript. OR-Tools CP-SAT finds weeks of the same
quality, so it does not pay for a Python service. "Plan my week" in the grocery sheet calls it.

## The question
`planDay` fills one day well and cannot see the other six. Over a week: which ranked plate goes in each slot?
All three options were scored by one function (`weekCost` in `lib/meals/week-search.ts`), goal by goal in this order:

1. **Fits.** Where `planDay` finds a plate that fits its target, the week may only pick one that fits.
2. **Repeats.** Meals over 3 with one main food, the same main in one slot on back-to-back days, and the same main in
   any two meals of a day (neighbours only until 2026-12-31). The very same plate counts twice. Then the misses that are left.
3. **Shopping.** Different foods to buy, plus one for each fresh food that only one meal uses. Fresh is the produce
   section: the repo has no shelf life, pack size or complete prices, so none is assumed.
4. **Foods at home** that no meal uses.
5. **Plate score** lost against the best plate of each slot, in thousandths.

The plates offered score at least 0.35 of the slot's best main (0.5 until 2026-12-31), and 0.8 of the best plate with the same main. Plates that
fit and plates that miss are judged apart, so a miss is never measured against a plate that fits.
A plate never gives up the fat, or the vegetable or fruit, that the day planner's own plate has.
Without the second floor the shopping goal drops the vegetable: 76 of the 336 main meals measured kept one, against 336 with it.

## Result
36 made-up weeks: 12 rule cohorts, 3 pool sizes (a short list, a longer list, the open world), 3 to 6 meals,
1,600 to 2,900 kcal, half with food at home; 1,134 meals. Then 36 more with other pairings (`--turn 1`), as a check on
weeks the search was not tuned on. CP-SAT is 9.15.6755 with a fixed seed, 5 seconds and 4 workers. Sums over each set. The TypeScript and
`planDay` columns are of the current code. CP-SAT was measured once, before fits and misses were judged apart; TypeScript
then had 1,097 fits and 571 and 586 repeats, the same as CP-SAT. The change gives fewer repeats for a few more misses:

| | seven `planDay` | TypeScript | CP-SAT |
|---|---|---|---|
| **First set:** fitting plates | 1,083 | 1,089 | 1,097 |
| repeats | 1,229 | 550 | 571 |
| different foods to buy | 512 | 338 | 338 |
| shopping goal | 580 | 342 | 341 |
| foods at home not used | 14 | 5 | 4 |
| score lost per meal | 0.107 | 0.162 | 0.152 |
| time, median / worst | 16 / 91 ms | 75 / 352 ms | 330 / 5,200 ms |
| **Second set:** fitting plates | 1,068 | 1,093 | 1,097 |
| repeats | 1,153 | 571 | 586 |
| different foods to buy | 550 | 339 | 340 |
| shopping goal | 595 | 345 | 346 |
| foods at home not used | 12 | 1 | 1 |
| score lost per meal | 0.101 | 0.158 | 0.149 |
| time, median / worst | 18 / 99 ms | 65 / 367 ms | 260 / 5,050 ms |

**After the ranking change of 2026-12-31** (`docs/decisions/2026-12-31-daily-plan-variety.md`), day by day against
TypeScript: first set 1,084 and 1,089 fitting plates, 963 and 532 repeats, 665 and 346 different foods to buy; second set
1,079 and 1,092, 972 and 530, 697 and 373. The day plans vary more, so they need more foods; the week still brings the
list down, and is better in all 72 weeks.

**After the whole-day rule of the same date**, with repeats counted the new way: first set 1,084 and 1,087 fitting plates,
1,257 and 810 repeats, 665 and 422 different foods to buy; second set 1,079 and 1,090, 1,286 and 792, 697 and 410. Before it
the week saved food by serving one plate twice in a day. Over these 72 weeks and 12 with a new account's foods (2,604 meals):

| | day by day | week before | week now |
|---|---|---|---|
| same plate twice in a day | 6 | 369 | 7 |
| same main food twice in a day | 400 | 710 | 404 |
| meals with under 45 % of their fat | 270 | 383 | 216 |
| main meals with no vegetable | 23 | 26 | 19 |
| breakfasts with no fruit or vegetable | 381 | 482 | 355 |
| different foods to buy | 1,672 | 925 | 1,066 |

The times of the two searches come on top of ranking the plates, which is most of the `planDay` time. The CP-SAT time
leaves out the start of Python and any network call.

- TypeScript is better than seven day plans in all 72 weeks.
- On the same options as CP-SAT (the earlier code) the median gap is 0 %; the worst is 6.9 % in the first set and 0.1 % in the second. The strict reading,
  the gap in the first goal where the two differ, is at worst 8.3 % (13 shopping points against 12).
- CP-SAT proved its week the best one in 28 and 27 of 36. In the others TypeScript often found a shorter list.

## What it costs
- The plates hold fewer foods: 2.6 on average against 3.2 over 24 weeks of 4 meals. The vegetable stays on every main meal of those weeks.
- With a short list repeats remain: 5 or 6 meals a day from a few mains cannot stay under 3 uses each.
- Halal and kosher are not in the benchmark: they need certified foods, and the made-up pools have none.

Run it again with `pnpm exec tsx scripts/bench/plan-week.ts [--turn 1] [--problems <file>]`; the file holds the weeks as numbers
for another solver. The CP-SAT script is not in the repo, so this command alone gives the first two columns only.

## In the app
"Plan my week" is in the first step of the grocery sheet (`components/shopping/flow/PlanWeek.tsx`), not in the coach:
the groceries are what a planned week changes most.
- Meals that are eaten or set by the person stay, and count for repeats and shopping.
- Each date uses the target in force on it, its own shopping focus and "Quick meals".
- Only foods the food rules clear are offered, because the save refuses any other.
- It plans at most 7 days, in a worker, and saves only after "Use these meals". Undo puts the days back, and leaves a meal that was changed since. A meal eaten or edited, or a rule changed, while the week saves stops the save and puts the others back.
- A saved meal counts as set by the person: a second run keeps it, and a later target does not resize it.
