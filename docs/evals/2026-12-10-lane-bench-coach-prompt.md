# Lane bench — 2026-12-10

Phase 13 §3.2. 3 run(s) per fixture. Synthetic D0/D1 fixtures only (scripts/eval/lane-bench/fixtures.json). Latency is the wall clock of one model call from this machine, under each lane's own deadline: it is not an end-to-end coach turn or capture, so it is not §7 gate evidence. Cost counts every completed provider attempt (including schema-rejected retries); calls with no known usage are counted apart.

| Lane | Model | n | p50 ms | p95 ms | Schema-valid | Accuracy | Cost | Cost/call | Usage unknown |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| coach_tools | google/gemini-3-flash-preview | 27 | 2455 | 2996 | 100 % | 100 % | $0.09185 | $0.00340 | 0 |
| coach_tools | google/gemini-3.8-flash | 27 | 179 | 354 | 0 % | 0 % | $0.00000 | $0.00000 | 27 |
| coach_tools | google/gemini-4-hydrogen | 27 | 6716 | 14498 | 96 % | 96 % | $0.41483 | $0.01596 | 1 |
| coach_tools | google/gemini-4-neon | 27 | 178 | 15005 | 7 % | 7 % | $0.10934 | $0.05467 | 25 |
| coach_tools | deepseek/deepseek-v4.1-flash | 27 | 2621 | 4350 | 93 % | 74 % | $0.02523 | $0.00097 | 1 |

## Verdicts against the current pins

- coach_tools: google/gemini-3.8-flash does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.
- coach_tools: google/gemini-4-hydrogen does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.
- coach_tools: google/gemini-4-neon does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.
- coach_tools: deepseek/deepseek-v4.1-flash does not beat the pin google/gemini-3-flash-preview on model-call p95 and accuracy under the §3.2 rule. End-to-end §7 timings are not measured here.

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
- coach_tools google/gemini-4-neon t1: timeout
- coach_tools google/gemini-4-neon t2: timeout
- coach_tools google/gemini-4-neon t5: http_402
- coach_tools google/gemini-4-neon t6: http_402
- coach_tools google/gemini-4-neon t7: http_402
- coach_tools google/gemini-4-neon t8: http_402
- coach_tools google/gemini-4-neon t9: http_402
- coach_tools deepseek/deepseek-v4.1-flash t1: schema_invalid
- coach_tools deepseek/deepseek-v4.1-flash t4: schema_invalid
- coach_tools google/gemini-3.8-flash t1: http_404
- coach_tools google/gemini-3.8-flash t2: http_404
- coach_tools google/gemini-3.8-flash t3: http_404
- coach_tools google/gemini-3.8-flash t4: http_404
- coach_tools google/gemini-3.8-flash t5: http_404
- coach_tools google/gemini-3.8-flash t6: http_404
- coach_tools google/gemini-3.8-flash t7: http_404
- coach_tools google/gemini-3.8-flash t8: http_404
- coach_tools google/gemini-3.8-flash t9: http_404
- coach_tools google/gemini-4-neon t1: http_402
- coach_tools google/gemini-4-neon t2: http_402
- coach_tools google/gemini-4-neon t3: http_402
- coach_tools google/gemini-4-neon t4: http_402
- coach_tools google/gemini-4-neon t5: http_402
- coach_tools google/gemini-4-neon t6: http_402
- coach_tools google/gemini-4-neon t7: http_402
- coach_tools google/gemini-4-neon t8: http_402
- coach_tools google/gemini-4-neon t9: http_402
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
- coach_tools google/gemini-4-neon t1: http_402
- coach_tools google/gemini-4-neon t2: http_402
- coach_tools google/gemini-4-neon t3: http_402
- coach_tools google/gemini-4-neon t4: http_402
- coach_tools google/gemini-4-neon t5: http_402
- coach_tools google/gemini-4-neon t6: http_402
- coach_tools google/gemini-4-neon t7: http_402
- coach_tools google/gemini-4-neon t8: http_402
- coach_tools google/gemini-4-neon t9: http_402

## Reading (2026-12-10)

Same lane, fixtures and day as `2026-12-10-lane-bench.md`, after a change to the coach prompt
only (`lib/coach/prompt.ts`), plus `deepseek/deepseek-v4.1-flash` as a new candidate. 3 runs × 9
cases per model.

The prompt change, in three parts:

1. The `show_card` rule is now mandatory: questions about today's numbers or one planned meal
   always get a card, even when YOUR DAY already holds the answer.
2. The `show_chart` rule forbids saying that a chart or a week's numbers are shown unless
   `show_chart` is called in that step.
3. The TURN FORMAT line says a tool step also shows a block (`show_card`, `show_chart`,
   `quick_replies`, `gut_checkin`) "even when you know the answer". It comes with one worked
   two-step card example.

The fixture questions do not appear in the prompt. The prompt's examples use other wording ("how
much fat do I still need", "what am I having later", "what's in Meal 2").

Per case (correct / runs):

| Case | Ask | pin, old prompt | pin, rules only | pin, final prompt | deepseek-v4.1-flash |
|---|---|---:|---:|---:|---:|
| t1 | How am I doing today? (card: progress) | 3/3 | 0/3 | 3/3 | 2/3 |
| t2 | On track with protein? (card: progress) | 0/3 | 2/3 | 3/3 | 2/3 |
| t3 | What's in my next meal? (card: meal) | 0/3 | 2/3 | 3/3 | 1/3 |
| t4 | Tell me about Meal 3 (card: meal) | 0/3 | 1/3 | 3/3 | 0/3 |
| t5 | Dinner ideas (no card) | 3/3 | 3/3 | 3/3 | 3/3 |
| t6 | Calories this week (chart) | 1/3 | 2/3 | 3/3 | 3/3 |
| t7 | Log 2 eggs (log path, no card) | 3/3 | 3/3 | 3/3 | 3/3 |
| t8 | Stomach feels off (gut check-in) | 3/3 | 3/3 | 3/3 | 3/3 |
| t9 | Change my breakfast (quick replies) | 3/3 | 3/3 | 3/3 | 3/3 |
| | **Total** | 59 % | 70 % | **100 %** | 74 % |

How to read the columns:

- **"Rules only"** is an interim run with parts 1–2 and without part 3. The pin then wrote the
  short "the card carries the numbers" reply as a final step and never called the card, which
  broke t1. Part 3 fixed that.
- **The pin with the final prompt** answers 27 of 27 correctly: p50 2.5 s, p95 3.0 s,
  $0.0034 per step. The old prompt gave p95 10.2 s and $0.0025. A card answer is one more step
  (tool, then final), so a whole card turn costs about two steps.
- **deepseek-v4.1-flash** (via OpenRouter under the app's ZDR rules) is cheap: $0.001 per step,
  p95 4.4 s. It gets 74 %. Most misses send `show_card` args as a bare string (`"parts"`) instead
  of an object. Two calls end with output cut off or empty. It is not good enough for the coach
  on this route.
- **gemini-4-hydrogen** gets 96 %: p95 14.5 s, $0.016 per step.
- **gemini-4-neon**: 23 of its 27 calls failed with HTTP 402. The OpenRouter account's prepaid
  credit was below the worst-case cost of a Neon request. Neon's row measures the account, not
  the model.
- **gemini-3.8-flash** still answers 404 on this route (no endpoint meets `zdr: true`).

**Decision: no pin change.** The pin with this prompt is the best row on accuracy, latency and
cost. Both runs together cost about $1.73 (OpenRouter `usage.cost`).

**Not yet measured:** after this run, a GPT-6.2 Sol review added three exceptions to the card rule:
no card when the turn also logs or changes something, when the person names a symptom, or for
meal ideas. It also said that block tool steps do not override rule 11's "answer reads from YOUR
DAY". The 100 % above was measured on the wording before those exceptions. A re-run was skipped
because the OpenRouter account had about $0.20 of prepaid credit left. Run it again once the
account has credit:
`zsvault run --env OPENROUTER_API_KEY=openrouter_api_key -- mise exec -- pnpm exec tsx --conditions=react-server scripts/eval/lane-bench.ts --runs 3 --lanes coach_tools`.
