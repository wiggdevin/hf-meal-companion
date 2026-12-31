# W091 — Coach streaming (OD06), as built 2026-10-17

Owner decision OD06 (`docs/decisions/2026-10-12-owner-decisions.md`): build streaming now; stream
the final call's text as a draft until verification passes, release cards once validated, and cut
serial model round trips. Measurement: `docs/readiness/2026-10-11/w065-coach-capture-speed.md`
(first-text p95 13.7–14.2 s; the whole reply was the first text).

## What the person sees

Before: the coach bubble showed only the thinking animation until the whole turn finished, usually
6–14 s.

After: once the model starts writing its final reply, the words appear in the bubble, muted, with
"Checking this answer" under them. When the turn finishes, the saved reply replaces the draft, and
any cards and actions appear then, never in the draft.

## How

- **Wire** (`lib/coach/stream-events.ts`). `POST /api/coach` with `Accept: application/x-ndjson`
  answers one JSON event per line: `draft` (the reply so far; `""` clears it), then `turn` (the
  exact body a plain request gets) or `error` (the status and body a plain request would answer).
  Sign-in, the rate limit and body checks still answer plainly before any stream starts. A request
  without the header is unchanged, so PlanSheet, attachments and older phones keep working.
- **Route** (`app/api/coach/route.ts`, `lib/server/coach-stream.ts`). The turn runs exactly as
  before, with one more dependency, the draft sink. The 38 s response deadline ends the stream with
  the same retryable 503; work still running finishes and saves, and the phone's retry replays it.
- **Providers** (`lib/ai/openrouter.ts` `readOpenRouterStream`, `lib/ai/gemini-stream.ts`). With
  `onText`, the coach's call streams (OpenRouter SSE with `stream: true`; Gemini
  `generateContentStream`). Everything else about the call is unchanged: callModel's gates, spend
  reservation, attempts, deadline and the one `ai_calls` row, billed from the last chunk's usage.
  The reply is still parsed and judged whole, once. A mid-stream provider error is a
  `ProviderHttpError` with its status only, like a non-2xx; an OpenRouter stream that ends before
  its usage chunk or `[DONE]` is a retryable 502, so no reply is ever billed at 0.
- **Draft** (`lib/server/coach-turn/{draft,checked-draft}.ts`, `lib/coach/draft-text.ts`). Each chunk is read for
  the top-level `text` of a `kind: "final"` step (a tool step's text never shows), cleaned by the
  same `sanitiseReply` as the saved reply, and sent at most every 80 ms. Only whole words show: a
  word still being written waits for the space or punctuation after it. A new model step (a
  correction round, a fallback model) or a provider retry clears the draft; the phone ignores
  drafts from any turn but the one it is waiting on.
- **Phone** (`lib/coach-client.ts` `postTurn(…, { onDraft })`, `components/coach/CoachDraftBubble.tsx`).
  The body is bounded by what is left of the coach's 40 s budget; a stream that ends without its
  turn is the retryable 503. `first-text` in `client_timings` is now the first draft on screen.
  Draft words are hidden from screen readers; the saved reply is announced as before.

## Safety: which words show before the reply is finished

The saved reply passes the reply check (`lib/server/reply-check.ts`) and coach-verify before anyone
reads it as an answer; a draft arrives before them. `previewStream`
(`lib/server/coach-turn/checked-draft.ts`) picks one of two drafts, and shows nothing until the
Avoid list has been read:

- **An account with food rules** (`draftsCheckedFor` in `lib/coach/draft-guard.ts`: a diet choice of
  the setup, a confirmed profile rule, a condition, a custom rule, an allergen, a banned category, or
  a food on the Avoid list; also when that list cannot be read) sees whole sentences. Each time a
  sentence or a line is finished, all words so far go through the reply check, the same one that the
  saved reply gets, with the cards and the shopping list of the step; the model writes those before
  the text, and without them nothing shows. Only a text that passed is shown, to the letter. What the
  turn logged or read from the plan excuses no food here. The question is checked as well, sentence by
  sentence, because "Yes, that is fine" names no food: when it names one that does not pass, or has
  more than five sentences, no draft is shown. When a later sentence does
  not pass, or cannot be checked in time, the words go away and the saved reply follows. (Since
  2026-12-31; before, these accounts saw no draft at all.)
- **Any other account** sees the words as they come, until a draft names a food that this turn looked
  up and the policy blocks; then the draft is cleared and no other one is sent that turn. The guard
  reads the text as written, ahead of what is shown, so not even a fragment of the word appears.

The saved reply is checked again as a whole, with reads of its own.

A draft can still say something the final checks change (a claim with no action). That is the "draft until verification passes" OD06 accepted; it is labelled
as being checked and is replaced within seconds.

## Not in this change

- **Fewer model round trips.** Most model turns make two calls: a tool step (often a card-building
  tool) and the final reply. Cutting the second call means the server writing the reply for card
  turns, which changes what the coach says. That needs the per-tool trace from production
  (`coach_intent_events`, `ai_calls`) to pick the safe cases; a Mac session with read access runs
  it. Streaming already covers the final call's writing time.
- **`Server-Timing` on the route** (W065 item 3): a stream sends its headers before the work, so
  the turn body's `timings` remains the server's report.
- No migration, no environment change. Nothing new is stored.
