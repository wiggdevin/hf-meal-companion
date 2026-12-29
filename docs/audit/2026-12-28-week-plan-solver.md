# Week planner: TypeScript search or OR-Tools (2026-12-28)

**Decision:** `planWeek` (`lib/meals/week.ts`) searches in TypeScript. OR-Tools CP-SAT finds weeks of the same
quality, so it does not pay for a Python service. Nothing calls `planWeek` yet.

## The question
`planDay` fills one day well and cannot see the other six. Over a week: which ranked plate goes in each slot?
All three options were scored by one function (`weekCost` in `lib/meals/week-search.ts`), goal by goal in this order:

1. **Fits.** Where `planDay` finds a plate that fits its target, the week may only pick one that fits.
2. **Repeats.** Meals over 3 with one main food, the same main in one slot on back-to-back days, and the same main in
   neighbouring meals of a day (`planDay` avoids that last one already). Then the misses that are left.
3. **Shopping.** Different foods to buy, plus one for each fresh food that only one meal uses. Fresh is the produce
   section: the repo has no shelf life, pack size or complete prices, so none is assumed.
4. **Foods at home** that no meal uses.
5. **Plate score** lost against the best plate of each slot, in thousandths.

The plates offered score at least 0.5 of the slot's best main, and 0.8 of the best plate with the same main.
Without the second floor the shopping goal drops the vegetable: 76 of 336 main meals kept one, against 336 with it.

## Result
36 made-up weeks: 12 rule cohorts, 3 pool sizes (a short list, a longer list, the open world), 3 to 6 meals,
1,600 to 2,900 kcal, half with food at home; 1,134 meals. Then 36 more with other pairings (`--turn 1`), as a check on
weeks the search was not tuned on. CP-SAT is 9.15.6755 with a fixed seed, 5 seconds and 4 workers. Sums over each set:

| | seven `planDay` | TypeScript | CP-SAT |
|---|---|---|---|
| **First set:** fitting plates | 1,083 | 1,097 | 1,097 |
| repeats | 1,229 | 571 | 571 |
| different foods to buy | 512 | 335 | 338 |
| shopping goal | 580 | 338 | 341 |
| foods at home not used | 13 | 5 | 4 |
| score lost per meal | 0.107 | 0.157 | 0.152 |
| time, median / worst | 32 / 140 ms | 115 / 624 ms | 330 / 5,200 ms |
| **Second set:** fitting plates | 1,068 | 1,097 | 1,097 |
| repeats | 1,153 | 586 | 586 |
| different foods to buy | 550 | 335 | 340 |
| shopping goal | 595 | 341 | 346 |
| foods at home not used | 12 | 1 | 1 |
| score lost per meal | 0.101 | 0.156 | 0.149 |
| time, median / worst | 32 / 156 ms | 102 / 628 ms | 260 / 5,050 ms |

The times of the two searches come on top of ranking the plates, which is most of the `planDay` time. The CP-SAT time
leaves out the start of Python and any network call.

- TypeScript is better than seven day plans in all 72 weeks.
- Against CP-SAT the median gap is 0 %; the worst is 6.9 % in the first set and 0.1 % in the second. The strict reading,
  the gap in the first goal where the two differ, is at worst 8.3 % (13 shopping points against 12).
- CP-SAT proved its week the best one in 28 and 27 of 36. In the others TypeScript often found a shorter list.

## What it costs
- The plates hold fewer foods: 2.6 on average against 3.2 over 24 weeks of 4 meals. The vegetable stays on every main meal.
- With a short list repeats remain: 5 or 6 meals a day from a few mains cannot stay under 3 uses each.
- Halal and kosher are not in the benchmark: they need certified foods, and the made-up pools have none.

Run it again with `pnpm exec tsx scripts/bench/plan-week.ts [--turn 1] [--problems <file>]`; the file holds the weeks as numbers
for another solver.

## Next slice
The coach's `plan_meals` already previews many dates behind one Confirm and one Undo. "Plan my week" can fill it from
`planWeek`, for at most its 21 meals. That slice has to:
- hold meals that are eaten or set by the person as fixed, and count them for repeats and shopping;
- hand over each date's target from the revision in force on that date, and foods at home from `readWeek`;
- pass the shopping focus and "Quick meals", which `planWeek` does not take yet;
- run off the main thread or on the server: over half a second here is longer on a phone.
