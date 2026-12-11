# 05 — Weight-loss accolades

Goal: people can mark and share real progress without exposing their body data and without the app
rewarding unsafe loss. Weight is one kind of milestone among several, with the same prominence.

```mermaid
flowchart TD
  T["Smoothed trend (20-day EMA)"] --> B{"Estimator out of burn_in?"}
  B -->|no| N["No weight milestone"]
  B -->|yes| P{"Safe pace and BMI above floor?"}
  P -->|no| Q["Private, neutral note only. No share button"]
  P -->|yes| M["Private milestone card"]
  M --> O{"User opts to share?"}
  O -->|OS share sheet| S1["Image card, relative change only"]
  O -->|Community, Phase 3| S2["Privacy scrub, then post"]
```

| ID | Feature | What it does | Value | Size | Phase | Source | Builds on |
|---|---|---|---|---|---|---|---|
| A1 | Trend milestone engine | Milestones from the smoothed trend, never one weigh-in: first 5 lb / 2.5 kg, 5 % and 10 % toward goal, 4 weeks steady at maintenance | H | M | 2 | N+C | `lib/expenditure.ts`, `WeightTrend` gate (F-091), rate goals |
| A2 | Safe-pace guard | No weight-loss milestone when the 4-week trend loss is above the safe pace (see question Q4), when the trend BMI is 18.5 or below, or in `burn_in` | Required | S | 2 | N+C | `lib/expenditure.ts` slope, target floors |
| A3 | Non-scale milestones | 30 protein days, 20 home-cooked meals, 10 lists completed, 4 weeks on budget, 12 weeks maintaining. Cumulative; never reset | H | S | 2 | N+C | Daily totals, plan days, shopping periods |
| A4 | Accolade card | HF card (ink or white): headline, time span, optional sparkline with no axis | H | M | 2 | N+C | `components/Sparkline.tsx`, `BodyWeightHero` visual |
| A5 | Share to OS | The card goes out through the share sheet; relative change only by default | H | S | 2 | N+C | `components/ShareButton.tsx` |
| A6 | Meals behind the milestone | Attach 1–3 budget meals eaten in the window | H | S | 3 | N | `lib/server/taste-history.ts`, P3 |
| A7 | Privacy scrub before posting | Preview of the exact public payload; raw weight hidden by default; audience choice | Required | S | 3 | N+C | Confirm-first pattern |
| A8 | Viewer hide | One setting hides every weight and body milestone from the viewer's feed | Required | S | 3 | N | `user_settings` (private) |

## Notes

- No body before/after photos (see Q2). Cards are typographic, with food photos only.
- Copy is neutral and never compares people. No "programme complete", no countdowns (both rejected
  in `docs/features.md`).
- Gain and maintenance goals get milestones too; "accolade" is never only about loss.
