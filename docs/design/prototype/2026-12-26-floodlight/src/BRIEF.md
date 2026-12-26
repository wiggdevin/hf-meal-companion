# How to draw one area of the prototype

You own the files `areas/<area>.mjs` and, if it gets long, `areas/<area>-<part>.mjs`. Change nothing else, commit nothing, start no other agents. No app code changes.

Direction: **Floodlight**. A stadium at night. Black ground, one photograph with the light on it, one enormous condensed figure or word, and one orange button by the thumb. Loud, exact, confident, never busy.

## Read first
1. `areas/today.mjs`: the finished example and the bar. Look at pictures of it before you draw.
2. `kit.mjs` (short) for the basics, `README.md` for every attribute and state value, `manifest.mjs` for your area's lines: that is the job. Build every one, with the same ids and kinds.
3. The Top Shelf file for your area, `../../2026-12-26-top-shelf/src/areas/<area>.mjs`: use it for what each screen must do, its links, its state keys and its true content. **Never copy its layout.** Top Shelf is white, calm and boxed; if your screen could be a dark version of it, start over.
4. `../../../directions/2026-12-26/src/a.mjs`: the approved look of Today, one meal, one set, a run, shop and community. If your area has one of these, keep that look and make it work.
5. `data.mjs` when you need dishes, recipes, the list or the week.

## The rule that matters most: no reused components
Every screen gets its own layout, drawn for its own job, in its own css. Write a `lead` for each: the one thing seen first, in a few words, different from every other screen (the build checks). No card, row or tile may be a helper used across screens. Shared: only what `kit.mjs` gives.
Two of your screens side by side must not look like one template with other words. Before you write, list your screens and give each a different shape. Shapes that work here: a figure at half the screen's width; a full-bleed photo with the words at the bottom; words as tall as a hand; a two-column split; a wall of photos; wide photo bands; a ledger with tall condensed amounts; a sentence with gaps to fill in; a poster; a wheel; numerals in a row; thick straight bars with the numbers inside; a before and after; a timeline made of big times. "Title, grey line, hairline rows, button" may appear on at most one screen in eight.

## The look
- **Colour.** `--background` black, `--surface`, `--raised`, `--border`, `--fg` white, `--soft`/`--text-muted` grey, `--fat` dimmer grey, `--protein` white, `--carbs` peach, `--danger` for errors and destructive words only.
- **Orange (`--primary`) is scarce.** It means the next thing to do, progress inside a filling figure or bar, and where you are now. One orange button per screen. Text on orange is always `--on-primary` (black). Never orange body text, an orange panel or an orange screen.
- **The fill.** `fill("712", "kcalPct", "n0", 'data-text="kcalEaten"')` pours orange into a figure from the bottom. Use it only for real progress that counts up toward a total, and print the total right beside it. A figure that doesn't progress is plain white. Don't put it on every screen.
- **Type.** `--display` is condensed: `font:800 40cqw/.8 var(--display);font-stretch:50%` for figures, `.t1 .t2 .t3` for capital titles, `text-transform:uppercase` with stretch 52 to 70% for big words. Size giant type in `cqw` so it fits 320 to 430. `--text` for everything you read. Body 16, labels 14, nothing under 12.
- **White screens** (`tone: "lit"`): only for something finished or earned. At most two in an area.
- **Photos.** `stage(photo("rice-bowl"), "both" | "down" | "top")` puts the picture behind the words; your css sets `.stage{height:…}` and `.stage img{object-position:…}`. Dishes are centred on dark wood, training clips are portrait in a dark studio. Words sit on the dark end of the shade, never on bright food or on a face or hands. A second photo treatment is a band or a wall. Cut-outs (`cut()`) stand on black, large, one or two at a time.
- Pictures must be true: a photo shows what the words say. No true photo means a type-led or figure-led screen, not a borrowed picture.
- No boxes inside boxes. Prefer black space, size and a hairline to a card. Don't leave half a screen empty either: make the lead bigger.
- Radii `--r-sm --r-md --r-lg` or a pill. Buttons are 56px pills. Gutters 16px, 4px rhythm.

## File shape
```js
export const state = { /* start values for your keys, as strings */ };
export default ({ icon, img, photo, cut, clip, thumb, pet, vis, ib, nav, stage, fill, recipes, dishes, slots, week, cart, extras, items, parts, stores, itemOf, target }) => {
  const S = {};
  S["screen-id"] = { lead: "The pace in tall figures", html: `…`, css: `…`, tone: "lit" /* rare */, over: "screen-under" /* sheets only */ };
  return S;
};
```
- `css` is nested under that screen by itself: write plain selectors. It cannot leak.
- `html` is the children of a column that scrolls: `.top` (44px row), content, then `<div class="foot">`, which sticks to the bottom. Sheets need no `.foot`. `margin-top:auto` on a child pushes it down. The kit resets margins on h1, p, ul, ol, dl and direct children, so you sometimes need `!important` on a margin.
- Every screen needs one `<h1>` (it may be small: `class="lab"`, or hidden: `class="sr"`) and a way out.
- Tab roots end with `${nav("shop")}` in `.foot`.

## Making it work
Every control must do something real, and the state must show it. Follow each flow to its end: add and it shows, finish and there is a summary, delete and it is gone. **Make it true, or change the words so they promise only what happens.** Reuse the state keys the Top Shelf file uses, so areas still talk to each other. Numbers must add up on the screen and across screens.
Links are `<a href="#id">`. Add `data-back` when the link returns to the screen it normally came from.

## Hard limits (the build stops on most)
- Nothing drawn: no `<svg>`, canvas, clip-path, `url()`, radial or conic gradients, maps, rings, dials, line charts, fake screenshots or shapes made in css. Charts are figures, rows or straight bars. Icons only through `icon()`. A straight `linear-gradient` is allowed only as a shade over a photo, to black.
- Colours only as tokens. `rgb()` only inside a shade, a shadow or a filter. No inline `style` except `style="--v:40%"`.
- Targets 44px or larger. Contrast 4.5:1 (3:1 for very large type).
- Titles six words or fewer. Buttons start with a verb. Short, friendly, 7th grade words with units (`kcal`, `g`, `mi`). No exclamation marks, em dashes, jargon or hype. Errors say what happened and offer "Try again".
- Sample people: Maya, Theo, Priya, Sam, Nora, Jon. The account belongs to nobody. No race or ethnicity questions. Today is Saturday, December 26, 2026.

## Links between areas
Your hub must lead to all your screens in a few taps. Every id in `manifest.mjs` exists. Recipe pages need a slug: `recipe:lemon-chicken-rice-broccoli`. `food-impact` reads the food in `l.look` (Today sends `l.look=chicken`).

## Finish
Build and check with the commands you were given until there are 0 findings. Look at every sheet of pictures you make, at 390x844 and at 320x640, and be hard on it. Redo the weakest third: empty halves, twins, crowded rows, words over bright food, giant type cut off at the edge. The bar is the best shipped sports app, not a wireframe.
