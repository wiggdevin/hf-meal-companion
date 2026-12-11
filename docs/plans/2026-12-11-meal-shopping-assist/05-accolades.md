# 05 — Weight-loss accolades

Goal: people can mark and share real progress without exposing their body data and without the app
rewarding unsafe loss. Non-weight milestones are on by default. Weight milestones are a separate
opt-in, off for anyone with a rate hold or under 18.

Sol's audit (BLOCK) asked to drop weight-loss rewards entirely. The owner asked for weight-loss
accolades, so this plan keeps them behind the guards below and puts the choice to the owner as Q3.

```mermaid
flowchart TD
  H{"18+, no rate hold, weight milestones switched on?"} -->|no| N["Non-weight milestones only"]
  H -->|yes| T["exp-3 trend, phase provisional or adaptive"]
  T --> P{"4-week loss within both caps and trend BMI above 18.5?"}
  P -->|no| Q["Private, neutral note only. No share button"]
  P -->|yes| M["Private milestone card"]
  M --> O{"User opts to share?"}
  O -->|OS share sheet| S1["Image card, relative change only"]
  O -->|Community, Phase 3| S2["Privacy scrub, then post"]
```

| ID | Feature | What it does | Value | Size | Phase | Source | Builds on |
|---|---|---|---|---|---|---|---|
| A1 | Trend milestone engine | Milestones from the stored exp-3 trend points, never one weigh-in: first 5 lb / 2.5 kg, 5 % and 10 % toward goal, 4 weeks steady at maintenance. Needs a new 4-week trend-slope function; none exists today | H | M | 2c | N+C | `lib/expenditure.ts` (`exp-3.1.0`, Theil–Sen), `shouldMountWeightTrend` phase gate, rate goals |
| A2 | Safe-pace guard | No weight milestone when: any `RATE_HOLDS` entry is set (`eating_disorder`, `pregnancy`, `breastfeeding`, `kidney`, `clinician_diet`); the account is a minor (birth year or minor profile); the trend is not yet `provisional`/`adaptive`; trend BMI is 18.5 or below; or the 4-week loss is above **either** 1 % of body weight per week **or** 0.9 kg (2 lb) per week | Required | S | 2c | N+C | `lib/profile/rate-eligibility.ts` (`RATE_HOLDS`, `isMinorOn`), new slope function | Required | S | 2c | N+C | `lib/expenditure.ts` slope, target floors |
| A3 | Non-scale milestones | 30 protein days, 20 home-cooked meals, 10 lists completed, 4 weeks on budget, 12 weeks maintaining. Cumulative; never reset | H | S | 2c | N+C | Daily totals, plan days, shopping periods |
| A4 | Accolade card | HF card (ink or white): headline, time span, optional sparkline with no axis | H | M | 2c | N+C | `components/Sparkline.tsx`, `BodyWeightHero` visual |
| A5 | Share to OS | The card goes out through the share sheet; relative change only by default | H | S | 2c | N+C | `components/ShareButton.tsx` |
| A6 | Meals behind the milestone | Attach 1–3 budget meals eaten in the window | H | S | 3 | N | `lib/server/taste-history.ts`, P3 |
| A7 | Privacy scrub before posting | Preview of the exact public payload; raw weight hidden by default; audience choice | Required | S | 3 | N+C | Confirm-first pattern |
| A8 | Viewer hide | One setting hides every weight and body milestone from the viewer's feed | Required | S | 3 | N | `user_settings` (private) |

## Notes

- No body before/after photos. This is a fixed rule, not an owner question (Sol). Cards are
  typographic, with food photos only.
- Copy is neutral and never compares people. No "programme complete", no countdowns (both rejected
  in `docs/features.md`).
- Gain and maintenance goals get milestones too; "accolade" is never only about loss.
