# Floodlight: the clickable prototype

Status: the chosen direction. The rules behind it are in `../../../directions/2026-12-26/a/DESIGN.md`.
The Top Shelf direction is saved in `../../2026-12-26-top-shelf/`.

Every screen of JADOS, recipes included, in one page you can click through. It is a design file. No app code is used or changed.

Open `../index.html` from this checkout, or build a single file that works anywhere with `--inline`. The left side lists every screen. On a phone the prototype fills the screen.

## What is in it

- `manifest.mjs` lists every screen and where the app has it today.
- `areas/*.mjs` holds the screens. Each has its own layout, its own css and a `lead`: the one thing you see first. No two screens may have the same lead. Nothing is carried over from the app's components or from Top Shelf.
- `kit.mjs` holds the basics all screens share: type sizes, buttons, chips, the photo layer, the filling figure, the tab bar, switch, field and bar.
- `data.mjs` is one invented day. It belongs to no account. The 24 recipes in `recipes.json` are the app's own, with safer egg and salmon wording. Nobody has cooked them from this file.
- `runtime.js` runs the links and the state. "Start again" clears it.
- `BRIEF.md` is how to draw one area.

Pictures are the app's own photos and cut-outs from `public/`. Icons are Lucide. Nothing is drawn. Recipes without a true photo of the dish show what goes in them. Outdoor runs and routes use type because the app has no outdoor pictures or maps.

## Build and check

```sh
node build.mjs                      # writes ../index.html
node build.mjs --only recipes --out /tmp/p
node build.mjs --inline /tmp/p      # one file, jados-floodlight.html
node check.mjs ../index.html --axe --sizes 390x844,320x640
```

Set `MODULES_ROOT` to a checkout with `node_modules` when this one has none, and `PLAYWRIGHT` and `AXE` to installed copies for the check.
The build stops on a missing screen, a screen with no lead or a used one, a dead link, a screen you can't reach from Today, a screen with no way out, a missing picture, a colour that is not a token, type under 12px or anything drawn.
The check opens every page, clicks every control once, and reports script errors, controls that do nothing, small targets, clipped words and contrast.

## Attributes

Put these on a button or link:

| Attribute | What it does |
|---|---|
| `data-set="k=v;k2=v2"` | Sets state. `k+=v` adds to a list. `@` in a key is the meal in view |
| `data-set="lunch~=stew"`, `data-set="goal.kcal=$y.kcal"` | `~=` leaves a meal alone once it is eaten. `=$k` copies the value of another key, if it has one |
| `data-toggle="k"`, `data-toggle="k=value"` | Turns a key on or off |
| `data-step="k" data-by data-min data-max data-from` | Adds to a number |
| `data-type="k" data-ch data-len` | One key of a keypad |
| `data-eat="lunch"` | Marks a meal eaten. `next` and `view` work too |
| `data-food="Egg\|72\|6\|0\|5"` | Adds a food to today: name, kcal, protein, carbs, fat. `data-times="key/100/150"` scales it by a typed amount |
| `data-plan="slug"` | Puts a recipe on the chosen day (`pday`) and meal (`pslot`), at the portion in `por.<slug>` |
| `data-cooked="slug*1.5"` | Marks the matching planned meal eaten at that size, or adds it as an extra |
| `data-fit="slug\|586"` | Sets the portion in `por.<slug>` so it comes close to tonight's dinner |
| `data-logsum="list"` | Adds the total of a list of `data-row` items to today |
| `data-unclock="id"` | Forgets a kept clock |
| `data-tag="list:tag"`, `data-one="group"`, `data-label` | Filters a list. Buttons in one group turn each other off |
| `data-toast="Saved"` | Shows a short message |
| `data-back`, `data-close` | Goes back, closes a sheet |

These show state:

| Attribute | What it does |
|---|---|
| `data-if="a & !b & c=2"` | Shows the element only when true. `text~egg\|eggs` is true when the text holds one of the words |
| `data-if="ok.tofu"`, `data-if="!no.milk"` | True when the active food rules allow a dish, or do not block a food |
| `data-row="list\|kcal\|p\|c\|f"` | A shown row adds to `sum.<list>.kcal`, `.p`, `.c`, `.f` and `.n`. `data-times="key/base"` scales it |
| `data-on="k=v"` | Sets `aria-pressed` on a button, `aria-checked` on a switch, `data-lit` on anything else |
| `data-text="k"`, `data-bar="k"`, `data-vis="lunch"` | Writes a value, sets a bar, shows a dish. `data-n` adds the comma to a typed number |
| `data-amt data-per` | Scales an amount |
| `data-key="k"` | Ties a field to a key |
| `data-clock data-dir data-while data-then` | A running clock. `data-keep="id"` lets it run on across screens and writes `clock.<id>` |
| `data-filter`, `data-list`, `data-count`, `data-none` | Search in a list. `data-near="list"` shows the three closest items, with what they miss in `data-miss` |

## Food rules, targets and the week

- `data.mjs` gives each dish `has`, the foods it holds. An area says which state key blocks what: `export const blocks = { "s.a0": { tags: ["milk"], label: "No milk" } }`. Any planned dish that holds a blocked food gives way to the first allowed one in `instead`, on every screen.
- `rules` is the list of active rules in words, `rulesCount` how many.
- `goal.kcal`, `goal.p`, `goal.c` and `goal.f` are the one target every screen uses. `daytype=rest` takes 200 kcal off it.
- `w.Mon` is Monday's dinner, `w.Mon.lunch` its lunch. `w.Mon.total` adds up all five meals.

## More state helpers

| Attribute | What it does |
|---|---|
| `data-calc="kcalPlan - v.kcal"`, `data-dp="1"` | Works a value out. `+ - * /` with a space on each side, no brackets. A missing key is 0 |
| `data-bar="k"` or `data-bar="a / b * 100"` | Sets `--v` to a percentage. Takes the same sums |
| `data-if="gut gt 3"`, `data-if="k lt 18"` | Number tests |
| `data-set="leaves#=-40"` | Adds a number |
| `data-set="l.list^=Egg\|72\|6"` | Pushes a row on a list. `$key` puts in the value of a key |
| `data-each="l.list"` on a parent that holds a `<template>` | Repeats it for each row. `{0} {1}` are the parts, `{i}` its place. `data-new` puts the newest first. `l.list.n` is the count |
| `data-drop="l.list\|{i}"` | Takes a row off |
| `data-parts="v" data-size="size.@"` on a `<ul>` | Writes the ingredients of a dish or recipe with grams and kcal, at that portion |
| `bd.m bd.d bd.y` | Birth date fields. They give `bd.age`, `bd.adult` and `bd.minor` |

One shopping list serves every screen: `on.<key>` it is on the list, `need.<key>`, `allowed.<key>`, `price.<key>`, `off.<key>` taken off, `add.<key>` put on, `got.<key>` in the cart, and `own` for typed items.
`store=corner|bay|hill` changes the prices, `store.<key>` and `trip.<key>` read each store. `shopTotal shopLeft shopSpent shopTrip shopGot shopPct shopRest budgetLeft budgetOver budgetPct` follow from it.

## Where the ideas come from

Only links are kept here. The pictures belong to their makers.

Savee, [Workout App](https://savee.com/devszerosum/boards/workout-app/): [sneaker shop](https://savee.com/i/h6CUMEo/), [running live activity](https://savee.com/i/pRhrv58/), [post-work relaxation](https://savee.com/i/zX28KIu/), [fitness timer](https://savee.com/i/bRiAgmJ/), [Towpath](https://savee.com/i/omYBovU/).

Mobbin: [Cal AI](https://mobbin.com/screens/cb3f4e20-2375-4264-ad81-f750ceca8829), [Bevel](https://mobbin.com/screens/29136467-97a8-471c-b528-7d45f38890ed), [Amazon Fresh](https://mobbin.com/screens/5ee7fc4c-b120-4372-a3c9-8eab9618ddb5), [Runna](https://mobbin.com/screens/00449989-971e-464c-825d-6a9b91d68862).

Mobbin, for recipes: [Noom](https://mobbin.com/screens/99817269-341f-4d2d-bf05-17162018a65b), [Swiggy](https://mobbin.com/screens/11386ee0-6786-4d17-ae0d-4627ea8a5120), [Lifesum browse](https://mobbin.com/screens/8adf39e2-6f44-4663-bb9e-690b010bf2d5) and [recipe](https://mobbin.com/screens/09abbe08-111a-4a5d-be64-ac871c6e3d24), Blue Apron [menu](https://mobbin.com/screens/fbf199d2-f904-42ae-a9ae-afe972acc37b), [ingredients](https://mobbin.com/screens/48abb101-7592-404e-8c4b-5464503eb2d5) and [steps](https://mobbin.com/screens/efd46517-8af3-4395-a301-7dfa97375ec2), BitePal [ingredients](https://mobbin.com/screens/e79da90b-05ba-47e3-827e-179210b89b60), [method](https://mobbin.com/screens/0fae7298-0f69-46db-8f9d-539aea047a38) and [food search](https://mobbin.com/screens/50bf5a7d-048c-4e99-b7d1-f1f252415078), MacroFactor [recipe](https://mobbin.com/screens/f3c03d98-460a-4fcd-b9e6-2fde9d68fae2) and [library](https://mobbin.com/screens/9709d49f-1ed5-49de-b3de-f2e0344489aa), [Cal AI amount entry](https://mobbin.com/screens/56e306c2-4984-4dd1-a796-6c7ba6ec23eb).
