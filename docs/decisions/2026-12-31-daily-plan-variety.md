# The plain daily plan may change: variety and plates people want (2026-12-31)

**Decision:** the ranking for an account with no taste values (`pref-0`) is no longer held to the Phase 17 output.
`rankPlates` and `planDay` still match a committed 365-date golden, and a deliberate change regenerates it and says
why in its pull request. The owner asked on 2026-12-31 why the meal recommendations were bad and asked for every
feature to be finished; the byte-identical rule was what kept JC-004 and the faults below open.

## What was wrong
Measured on `main` with the 29 foods a new account starts with, 2,200 kcal, 4 meals, 60 dates from 2026-12-31:

| | before | after |
|---|---|---|
| different meals (sets of foods) in 240 | 45 | 103 |
| days with a meal from the day before | 14 | 0 |
| days with one vegetable twice | 42 | 1 |
| meals led by tofu or tempeh for a person who eats meat | 68 | 18 |
| protein powder with no oats and no fruit-and-nut-butter shake | 30 | 0 |
| egg white with no whole egg | 17 | 2 |
| peanut butter with a vegetable | 11 | 0 |
| avocado with yogurt, oats or fruit | 9 | 0 |

Calories and protein stay on target on all 60 dates, and no slot lost its meal.

## What changed
- Sides within 0.25 of the best pair score, and the proteins of one affinity tier, take turns by date, and none comes
  first two days running.
- A day's second meal of the same kind of protein counts 0.8. Each meal then takes the sides the day has not used,
  and a plate the day had already is the last choice (JC-004: 0 repeats in 30 dates at 3, 4 and 5 meals). A day of
  quick meals keeps the meals that are quick already and may repeat one; so may a day that uses up chosen foods.
- `appeal` (`lib/meals/templates.ts`) lowers whole plates nobody would want. It never removes one, so a short food
  list still fills every slot.
- Tofu and tempeh count 0.75 beside meat, and lentils in the morning 0.6, unless the person's own meals, marks or
  cuisine say otherwise.
- "Plan my week" may take a main down to 0.35 of the best (was 0.5), because taking turns puts good mains lower.

Safety, Avoid, portion sizes and the protein portion are untouched: the change only orders plates that were already
allowed.

## Check
Three blind readers each compared 21 pairs of 3-day plans, old and new, shuffled, for 9 kinds of account. They
preferred the new plan in 61 of 63 comparisons (average 6.0 against 3.6 out of 10). The two losses were vegan plans
with too many bean dishes; two beans on one plate, yogurt on rice, and the same meal two days running were lowered
after that reading. The readers were AI reviewers, not customers, so this says the odd plates are
gone; it does not say people keep to the plan.

## Not covered
Shares of the day per meal (ruling R4), starter foods, and real recipes in the plan are separate changes.
