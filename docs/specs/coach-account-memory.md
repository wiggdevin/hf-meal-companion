# The coach's memory of a person

Owner's decision, 2026-12-24: build it. Every person gets one memory that all chats use. It learns
from what they say and from patterns in their logs, it shows what it keeps, and it asks before it
keeps a fact about health or about another person. This replaces the design that was cut from
phase 11 (`phase-11-conversations-memory.md` section 2); the last section says how each lesson of
that cut is met.

## What a person sees

- **In a chat.** They say "I never eat breakfast on Fridays". The coach answers, and under the
  answer stands one line: *Remembered: No breakfast on Fridays · Undo*.
- **A fact about health or another person.** The line asks first: *Shall I remember this? "Has
  asthma"* with **Remember** and **No**. Nothing is stored before the tap.
- **A change.** "I train at noon now" replaces "Trains at 6 am". Undo brings the older fact back.
- **"Forget that I train at noon"** removes it, with Undo. "What do you know about me?" lists it.
- **Settings › What your coach knows.** Every fact with its date and where it came from. Edit,
  delete, add one, delete all, and an off switch.
- **Patterns.** "You usually skip breakfast on Fridays" stands apart as a guess, with **Keep** and
  **Not right**. A pattern that was turned down is not offered again.

## Rules

1. **A memory never decides what is safe to eat.** Allergies, intolerances and diet rules are never
   stored here: the coach sends the person to their food rules. This is a refusal, not a question: the
   word lists of `lib/coach/fact-rules.ts` stand before every write (a turn, a tap on Remember,
   Settings, Keep). Nothing in `lib/policy` or in the reply check reads the memory, so a fact cannot
   loosen or replace a rule.
   The list is a net for plain words in English (and the word allergy in other scripts), not a proof: a
   sentence it does not know can pass, and it still decides nothing about what is safe. A fact that names
   a food stays only when every part of it tells a taste, a habit or another plain thing about the food,
   and nothing in it speaks of the body, a doctor or a refusal. It lets through on purpose: a soft taste
   ("not into dairy"), a condition or a faith without a food ("has asthma"), and coffee, tea or water. It
   refuses some harmless facts too ("wife is vegetarian"): those the person tells the coach in the chat.
2. **It never holds a number the app already owns**: calories, macros, body weight. Those live in the
   target revision and the profile. How much they take of a supplement is not one of them: "Takes 30 g of
   whey protein after training" (one portion, up to 60 g) stays, in their words, after a tap on Remember. This is also the list of a
   person's own supplements. The coach repeats it and never suggests an amount.
3. **It keeps only what the person said.** The model must quote the words it learned from, and the
   server (`lib/coach/learn.ts`) finds the clause of this turn's message that holds them. It keeps the
   fact only when that clause has every word and number of the fact, in the same sense (yes or no). The
   clause must be about the person: not a wife's taste, a story, a question, a wish, something that is
   over, or a plan for one day. For an answer of up to six words, the coach's last question counts too,
   when it asks about the person's habits and offers nothing. None of this depends on the model, and
   only a chat that shows the line under the reply learns (`showsMemory`).
   A clause about a food is refused under every topic when it names a reaction or a food that they cut
   ("I get hives from strawberries" as `health`). Of a goal, a wish is asked about ("I want to eat less sugar").
   An allergy or a diet that the message tells of this person never passes in silence: the saved reply
   says that it belongs in the food rules, unless the reply itself says where it goes, or everything the
   message tells is held already: by the food rules, by a card or by an Avoid action of the same turn
   (`lib/server/coach-turn/rules-held.ts`). A diet holds no allergy: "vegan" does not answer for "allergic
   to eggs". Two readers find what the message tells: a list of the common ways to say it
   (`lib/coach/rule-told.ts`), and the model, which points at the words with a line `rule||<quote>` in
   `memory`. Such a line stores nothing.
   "I can't have eggs or kiwi" beside a rule for eggs still gets it. A message with a photo, and an answer
   that comes without the model, do not go through this check. An answer that
   ran out of time, or that was asked for again, keeps nothing.
4. **It is data, never an instruction.** One line of at most 140 characters, no links, no control
   or invisible characters, and no order to the coach ("ignore the food rules", "you must …").
   A taste that a card or a list mark of the same turn keeps is not kept twice. Nothing is removed unless
   the person asks to forget it or says "I no longer …", and every word they use for it is in that fact.
   "Forget that" alone means the newest one. A new fact replaces an older one only when they say that
   something changed ("now", "instead"), both start with the same word and both fix the same kind of thing
   (a time, a day, a place, a food); else it comes next to it. A reply that
   promises to remember something that was not kept says so in the saved message; its answer stays. The
   text that streams in before that can still show the promise for a moment.
5. **Ask first, unless it is plain.** A fact is kept without a question only when all of this holds:
   - the clause is on the list of plain statements (`PLAIN` in `learn-words.ts`): a habit ("I train …", "I
     eat …"), a taste, a home, a job, a budget, a goal, or how the coach should answer every time;
   - every word after the verb is on a list too (`USUAL`): a time, a day, a number, how often, a usual
     place, a kind of training. "I walk on crutches", "I live in my car" and "I have 2 meals left" hold a
     word that is not on it. Only the food of a taste, or of what they eat every day, can be any word. What they
     drink and how they sleep are always asked about;
   - the fact leaves out no word of it except small ones ("really", "usually");
   - every other sentence of the message is a plain statement too, a question, an order or a filler, and
     none of them is about today, unless the fact says how often or is a taste, a home or a job;
   - the coach's last question was not about today and offered nothing to choose from;
   - it is not about health, belief or another person, by the model's topic or by a word list.

   Everything else that rule 3 lets through is asked about. The list says what is plain, not what is
   doubtful, so a sentence that nobody thought of leads to a question and not to a wrong fact. Passwords
   and words of self-harm are never kept and never asked about.
6. **What is shown is what is stored.** The database writes on the coach's message what became of
   each fact and in which words, in the same transaction. The line in the chat is built from that,
   not from the model.
7. **Off means off.** With the switch off, the coach neither reads nor writes facts. The facts stay
   until the person deletes them.
8. At most 60 facts, 3 new ones in a turn. When it is full, the coach says so; it drops nothing by
   itself.

## Storage (`supabase/migrations/20270128090000_coach_memories.sql`)

`coach_memories(user_id, id, topic, body, basis, pattern_key, dismissed, previous, learned_at, rev)`:
one row a fact. A replacement updates the row and keeps the older words in `previous`, for one Undo.
Delete removes the row, with the older words; a confirmed pattern keeps its key and no words. To undo
a removal, the same fact is added again. `coach_memory_settings(user_id, learning)` is the switch.

The owner may read both. Every write goes through the server. Facts go through `coach_memory_write`: one lock an
account, idempotent by id, a stale `rev` changes nothing, the same words never twice.
`coach_save_turn_memory` saves a turn and its facts together: a fact that fails costs no turn, and a
turn that fails keeps no fact.

Patterns (`lib/coach/patterns.ts`) are computed when Settings opens, by plain code, from the eight whole
weeks before today, and are never stored as guesses. Three kinds: the weekdays a person trains on (six of
eight weeks or more, up to five days), the time of day they train (three of four sessions, at least ten
sessions), and a meal that is missing on a weekday. A missing log is not a skipped meal, so the last one
counts only days with both other main meals in the log, only when the same meal is there on most other
days, and it stays a guess like the rest. An account with the eating disorder hold (`RATE_HOLDS`) never
gets one about meals. The coach's model never sees a guess.
A row exists only after **Keep** or **Not right**; the second holds the key and no words. The server
makes the words from the key, and it takes only a key that it writes itself, so no other words can be
kept as a pattern. A newer pattern of the same kind takes the place of the older one, and the older one is
not offered again. Turning one down says nothing about a habit on other days, which may still be offered.
**Delete all** also forgets what was turned down, so a guess can
come back after it.

## Slices

1. Storage (this file and the migration). **The migration must reach production before slice 2 merges.**
2. The word list and the route: read, add, edit, delete, delete all, off switch.
3. The coach reads the memory; the privacy notice and `docs/ai-data-handling.md` say so.
4. The Settings page.
5. The coach learns: the line in the chat with Undo and ask first, then the quote check and forget. The
   per-chat `memory` ends here: it is no longer sent or written, and goes with its chat. The check of a meal log after the reply rewrites `tool_calls`
   (`startPersistedCoachSanity`), so the turn must hand it the saved ones, with `memory`.
6. Patterns from the logs.

Settings comes before learning, so that no fact is stored before a person can see and delete it.

## Privacy

The facts are sent to the coach's model with each question while the switch is on, under the same
provider terms as the rest of the day context (`docs/ai-data-handling.md`). They are in the nightly
backup, they go with the account, and a turn that a connected app starts neither reads nor writes them.
A reply in the app can repeat a fact, and a connection with `read` can list the person's chats. A delete in Settings does not
change what a chat already shows: deleting the chat does.

## The lessons of phase 11

| Lesson | How it is met |
|---|---|
| Replace, dedupe and cap are several writes that could half fail | One row a fact and one function under one lock |
| A citation needs a trigger with rights that no user has | No citation: a fact has a date and a basis |
| The Save card had no client to show it | The line is a chat block with its own component, in the same slice as the write |
| A guarantee must not rest on the model | Rules 1, 3, 4 and 6 are code |
| A judge that is down must refuse | The word list needs no service; it is local |
| A stale goal can read as true | Each fact goes to the model with its date, and targets are never in it |
