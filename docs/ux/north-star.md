# JADOS: what good design means here

Decided 2027-01-02 from Devin's brief and a panel of three models (Claude, GPT Astra, Gemini Neon)
that answered apart and then argued their differences. This is the whole design contract. It is
short on purpose: it says what the app must feel like, not which grey to use.

**Status.** The screens in production still carry the earlier look. They are replaced one moment at a
time; until then their own tests and tokens stay. New work follows this page and never copies them.

## The one that matters most
Open the app and the right next thing is already there. One tap does it. If the guess is wrong, one
tap fixes it.

## In order
1. **The app decides first.** Breakfast at breakfast, the workout at the gym, groceries when due.
2. **At most one filled button on a screen, and at most one quiet second choice.** Anything else is
   the content itself (tap the 8 to change it) or a request to Dash.
3. **Dash proposes, the person says yes.** Never an open question when a good guess exists. Each
   change leaves a receipt with Undo.
4. **Readable from the gym floor.** Giant numbers, the main button in reach of a thumb, no keyboard.
5. **Nobody has to chat.** Frequent actions are instant, local taps. Chat is for the unusual.
6. **Recognisable with the logo covered.** Black, real photography, giant numbers, one hot orange.

## Three places
- **Now**: whatever this moment is, with the rest of the day under it. Tap an item to bring it forward.
  A choice made by hand holds until it is done. A running workout or timer always wins.
- **Plan**: the week, workouts, timers, groceries.
- **People**: the crew and its challenges.

Dash and the camera sit at the bottom of each of them. Dash is never a place of its own. Settings
open as a small card in the chat, or Dash changes them. This replaces the four destinations of JQ1
(2026-12-12) as each screen is rebuilt.

## Taps, counted honestly (opening the camera and the shutter both count)
| Moment | Taps |
|---|---:|
| Morning: see what is next | 0 |
| Ate the planned meal | 1 |
| Swap, or more protein | 2 |
| Something else, by photo, and the day put right | 3 |
| Too tired for legs (hold Dash and say it, then yes) | 2 |
| Finish a set; rest starts by itself | 1 |
| Fix 8 reps to 4 | 2 |
| Start a saved timer (from Plan) | 2 |
| The week's groceries to the store cart (from Plan) | 2 |

## The look
- Ground is black everywhere; food and training photos are both dark, so one ground holds them.
- White type, grey for the quieter words, and one orange for what is live or next. No second accent.
- Numbers are the illustration: wide, heavy, tabular, as large as the screen allows.
- Photos are real and run edge to edge. No drawn stand-ins of any kind.
- While training, the whole screen is the signal: orange means work or the rest clock, black means ready.
- Motion keeps things in place: the thing tapped becomes the next thing. Reduced motion is respected.

## What design never changes
- Allergy, diet and target numbers belong to the server. Design never hides or softens them.
- What waits for a Confirm tap is set in `docs/decisions/2026-12-25-coach-confirms-wider-changes.md`:
  food-safety removals, targets, several days at once. Spending money always does.
- An estimate is called an estimate. No price, calorie or rep count is claimed that was not known.
- Touch targets at least 44 px, text contrast at least 4.5:1, every control named for a screen reader.

The earlier design, its plans and its assets were archived outside the project on 2027-01-02.
