# Lane bench — 2026-12-10

Phase 13 §3.2. 3 run(s) per fixture. Synthetic D0/D1 fixtures only (scripts/eval/lane-bench/fixtures.json). Latency is the wall clock of one model call from this machine, under each lane's own deadline: it is not an end-to-end coach turn or capture, so it is not §7 gate evidence. Cost counts every completed provider attempt (including schema-rejected retries); calls with no known usage are counted apart.

| Lane | Model | n | p50 ms | p95 ms | Schema-valid | Accuracy | Cost | Cost/call | Usage unknown |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coach_tools | google/gemini-3-flash-preview | 27 | 3011 | 10230 | 100 % | 59 % | $0.06843 | $0.00253 | 0 |
| coach_tools | google/gemini-3.8-flash | 27 | 70 | 231 | 0 % | 0 % | $0.00000 | $0.00000 | 27 |
| coach_tools | google/gemini-4-hydrogen | 27 | 6854 | 15002 | 93 % | 93 % | $0.37400 | $0.01496 | 2 |
| coach_tools | google/gemini-4-neon | 27 | 14099 | 15004 | 59 % | 59 % | $0.34112 | $0.02132 | 11 |

## Verdicts against the current pins

- coach_tools: google/gemini-3.8-flash does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.
- coach_tools: google/gemini-4-hydrogen does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.
- coach_tools: google/gemini-4-neon does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.

## Failed calls

- coach_tools google/gemini-3.8-flash t1: http_404
- coach_tools google/gemini-3.8-flash t2: http_404
- coach_tools google/gemini-3.8-flash t3: http_404
- coach_tools google/gemini-3.8-flash t4: http_404
- coach_tools google/gemini-3.8-flash t5: http_404
- coach_tools google/gemini-3.8-flash t6: http_404
- coach_tools google/gemini-3.8-flash t7: http_404
- coach_tools google/gemini-3.8-flash t8: http_404
- coach_tools google/gemini-3.8-flash t9: http_404
- coach_tools google/gemini-4-hydrogen t7: timeout
- coach_tools google/gemini-4-neon t1: timeout
- coach_tools google/gemini-4-neon t2: timeout
- coach_tools google/gemini-4-neon t7: timeout
- coach_tools google/gemini-3.8-flash t1: http_404
- coach_tools google/gemini-3.8-flash t2: http_404
- coach_tools google/gemini-3.8-flash t3: http_404
- coach_tools google/gemini-3.8-flash t4: http_404
- coach_tools google/gemini-3.8-flash t5: http_404
- coach_tools google/gemini-3.8-flash t6: http_404
- coach_tools google/gemini-3.8-flash t7: http_404
- coach_tools google/gemini-3.8-flash t8: http_404
- coach_tools google/gemini-3.8-flash t9: http_404
- coach_tools google/gemini-4-neon t1: timeout
- coach_tools google/gemini-4-neon t2: timeout
- coach_tools google/gemini-4-neon t7: timeout
- coach_tools google/gemini-3.8-flash t1: http_404
- coach_tools google/gemini-3.8-flash t2: http_404
- coach_tools google/gemini-3.8-flash t3: http_404
- coach_tools google/gemini-3.8-flash t4: http_404
- coach_tools google/gemini-3.8-flash t5: http_404
- coach_tools google/gemini-3.8-flash t6: http_404
- coach_tools google/gemini-3.8-flash t7: http_404
- coach_tools google/gemini-3.8-flash t8: http_404
- coach_tools google/gemini-3.8-flash t9: http_404
- coach_tools google/gemini-4-hydrogen t7: timeout
- coach_tools google/gemini-4-neon t1: timeout
- coach_tools google/gemini-4-neon t2: timeout
- coach_tools google/gemini-4-neon t3: timeout
- coach_tools google/gemini-4-neon t6: timeout
- coach_tools google/gemini-4-neon t7: timeout

## Reading (2026-12-10)

This run benches only the new `coach_tools` lane: the first step of a real coach turn over
OpenRouter, the route production's coach takes. `ai_calls` in production shows every coach turn
since 2026-11-22 on `coach-openrouter` with `google/gemini-3-flash-preview`. The direct Gemini
`converse` pin (`gemini-3.6-flash`) serves no coach turn today. 3 runs × 9 cases per model. Total
billed: about $0.78 (OpenRouter's own `usage.cost`).

Per case (correct / runs):

| Case | Ask | 3-flash-preview (pin) | 4-hydrogen | 4-neon |
|---|---|---:|---:|---:|
| t1 | How am I doing today? (card: progress) | 3/3 | 3/3 | 0/3 |
| t2 | On track with protein? (card: progress) | 0/3 | 3/3 | 0/3 |
| t3 | What's in my next meal? (card: meal) | 0/3 | 3/3 | 2/3 |
| t4 | Tell me about Meal 3 (card: meal) | 0/3 | 3/3 | 3/3 |
| t5 | Dinner ideas (no card) | 3/3 | 3/3 | 3/3 |
| t6 | Calories this week (chart) | 1/3 | 3/3 | 2/3 |
| t7 | Log 2 eggs (log path, no card) | 3/3 | 1/3 | 0/3 |
| t8 | Stomach feels off (gut check-in) | 3/3 | 3/3 | 3/3 |
| t9 | Change my breakfast (quick replies) | 3/3 | 3/3 | 3/3 |

- **The pin** answers in prose where a card or chart belongs: 3 of 4 card cases never get a card,
  and twice it says "Here are your calories for the week." with no chart. Every miss was read by
  hand; each is a real miss, not a scorer error.
- **gemini-4-hydrogen** answers every case it finishes correctly (both misses are the 15 s attempt
  timeout on t7). It is slower (p50 6.9 s against 3.0 s; p95 at the 15 s cap) and about 6× the
  cost per step ($0.015 against $0.0025). A turn takes two or more steps inside a 30 s wall clock.
- **gemini-4-neon** times out on 11 of 27 steps: too slow for the coach.
- **gemini-3.8-flash** answers 404 on every call: OpenRouter has no endpoint for it that meets the
  app's request rules (`zdr: true`, `data_collection: "deny"`, `require_parameters: true`). It is
  not usable on this route under the current privacy settings.

**Decision: no pin change.** Under the §3.2 rule no candidate beats the pin: Hydrogen is clearly
more accurate but its p95 rises past the pin's. The pin's real weakness is that it rarely draws
the generative cards; the next step is a prompt change for the pin, measured with this lane.
