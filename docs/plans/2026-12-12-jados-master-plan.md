# JADOS master plan

> 2027-01-02: navigation (JQ1, phase 02) and everything about the look are superseded by
> [the north star](../ux/north-star.md). The rest, including the authority table, still holds.

**12 December 2026 · Web and iPhone · Product decisions approved in three rounds.** This plan scopes future work from the upgrade branch at `26af5e7`. The first release candidate must make one real day work end to end. A member can start a planned lift, finish it, choose a suitable meal and update a shopping basket. They can use controls or ask Dash. Either path leaves the same account state.

```mermaid
flowchart TD
  A["01 Audit and repair"] --> B["02 Simplify navigation"]
  B --> C["03 Give Dash reliable actions"]
  C --> D["04a Compare and export"]
  C --> E["05a Lift, log and import runs"]
  E --> F["06 Adapt meals and charts"]
  D --> G{"Does a full day pass both ways?"}
  F --> G
  G -->|Repair and retest| A
  G -->|Second failure| K["Hold and narrow the pilot"]
  G -->|Yes| H["07 Community and learning"]
  H --> I["08 Membership and rewards"]
  I --> J["Verify the release on web and iPhone"]
```

**[Interactive roadmap](jados-master-plan.html)** · [Product decisions](../decisions/2026-12-12-jados-product-decisions.md) · [Opus audit and resolutions](../audit/2026-12-12-jados-plan-audit.md). The roadmap illustrates proposed behavior. Screenshots in the audit will document actual behavior.

## What changes for a member

Today has one primary action, a persistent way to ask Dash and at most two secondary suggestions before scrolling. Extra detail opens in context. Once introduced, the four destinations stay fixed across contexts. A widget can change when the task changes. A control cannot move under a finger, steal focus from an editor, or disappear during a session.

| Moment | Today brings forward | What stays under the member's control |
| --- | --- | --- |
| Before work | A planned run or lift, last performance and available time | Start, reschedule or dismiss. A prediction never starts recording. |
| Training | Active set, weight, reps, next lift and rest timer, or live distance, pace and splits | Pause, correct or resume after a lock, interruption or reconnect. |
| Finish | Session recap, source of energy estimate, recovery context and next meal | Check the summary, edit a manual entry or undo. Missing energy stays unknown. |
| Lunch away | Matching nearby options with price, source, distance and dietary uncertainties | Use another area, filter, ask why, or cook instead. |
| Evening | Scale dinner from two people to four, adjust the basket, start guided cooking | Keep personal portions separate from the number of people eating. |
| Review | A chart requested in plain language, with its dates, units and gaps | Inspect the data, pin it or ask a follow-up. Clear a learned preference. |

### Approved decision register

All 20 answers are included. The gate names below describe delivery order. They do not remove later capabilities from scope.

| Decision | Approved direction | Delivery |
| --- | --- | --- |
| JQ1 A | Today, Shop, Train, Community. Settings moves to profile. Dash is contextual. | 02 |
| JQ2 C | Optimize the whole trip. A person can always choose the store. | 04 |
| JQ3 C | Integrated running and strength with intelligent coaching. Start with these two sports. | 05–06 |
| JQ4 C | Friends, clubs, challenges and discovery, including food, education and creator adaptation. | 07 |
| JQ5 C | Dash can operate the application with safeguards and receipts. | 03 |
| JQ6 D | Learn the balance of nutrition, taste, time, convenience and price. | 03–04 |
| JQ7 C | Remember chosen areas with permission. Support travel, manual entry and nearby lunch by diet, budget and taste. | 04 |
| JQ8 C | Maintain a live list from meals, servings, pantry, travel and purchases. | 04 |
| JQ9 D | Save money, Balanced and Premium, with learned brand, quality and travel preferences. | 04 |
| JQ10 A+B+C+D | Export, retailer handoff, in-app checkout and authorized automatic replenishment. | 04a–d |
| JQ11 D | Combine photos, receipts, purchases and estimated consumption with uncertainty. | 04 |
| JQ12 C | Stable navigation, time-aware widgets, pins and learned routines. | 02–03 |
| JQ13 C | GPS running, routes, records, social sharing and adaptive race preparation. | 05–07 |
| JQ14 D | Manual sets, professional programs and generated training with progression and substitutions. | 05 |
| JQ15 C | Liquid Dynamic Nutrition coordinates training, food, recovery and sleep. | 06 |
| JQ16 C | Dashboards, generated interactive charts, insights and weekly recaps. | 06 |
| JQ17 C | Free publishing, education, discovery and a paid creator marketplace. | 07–08 |
| JQ18 C | Free, individual at $49.99/month and household at $79.99/month as US launch hypotheses. | 08 |
| JQ19 D | Badges, points, a wallet, partner offers and a marketplace for products and experiences. | 08 |
| JQ20 C + optional D | Proactive assistance with specific, revocable automation permissions. | 03, 04d, 08 |

## Starting evidence and constraints

The [Round 3 parity record](../design/jados-round-3-parity.md) and [shopping proposal](2026-12-11-meal-shopping-assist/README.md) provide context. Decision IDs JQ1–JQ20 supersede earlier placement proposals and the historical rejection of social. They are independent of the prior shopping Q1–Q9. Preserve the [privacy and moderation requirements](2026-12-11-meal-shopping-assist/06-safety-privacy.md). Check current behavior in the app before closing any gap.

| Area | Already present on the branch | Missing proof or planned extension |
| --- | --- | --- |
| Shell | [Current navigation](../../components/dock/TabCapsule.tsx), [Today](../../components/jados/Today.tsx), [iPhone web shell](../../apple/MealCompanion/Apps/iOS/JADASWebShellView.swift) | Four new destinations, native recording, signed-in parity, device recovery and accessibility |
| Intelligence | [Typed UI](../../lib/coach/ui-blocks.ts), [meal hydration](../../lib/coach/blocks/show-card.ts), [MCP registry](../../lib/mcp/registry.ts), [meal ranking](../../lib/meals/preference.ts) | Cross-surface action parity, preference controls, replay evidence and charts |
| Shopping | [Location and ZIP](../../components/shopping/build/StepStores.tsx), [price arithmetic](../../lib/shopping/pricing.ts), [pantry](../../components/shopping/PantryPanel.tsx) | Verified store inventory, current comparable prices and all fulfillment paths |
| Activity | [Workout contracts](../../lib/health/workouts.ts), [exercise section](../../components/body/ExerciseSection.tsx), [energy overlay](../../lib/nutrition/liquid-dynamic.ts) | Live run and lifting sessions, end-to-end device tests and coordinated programming |
| Social | [Community workspace](../../components/social/CommunityWorkspace.tsx), [age checks](../../lib/social/adult.ts), [moderation](../../lib/social/moderation.ts) | Dedicated pages, safe discovery, licensed adaptation, moderation operations and paid entitlements |

The earlier screenshots used samples. They establish a visual reference only. [Draft PR 323](https://github.com/wiggdevin/hf-meal-companion/pull/323) lists six prerequisites. Its branch diff against origin/main contains **ten** forward migrations. Check actual environment history and intervening migrations before planning any deployment.

| Sequence | Versions in order | Purpose |
| --- | --- | --- |
| 1–3 | 20270113090000 → 20270113090100 → 20270113090200 | HealthKit workouts, ingest v2, manual entries |
| 4–6 | 20270113090300 → 20270113090400 → 20270113090500 | MCP scopes, agent connectors, nutrition preferences |
| 7–10 | 20270114090000 → 20270114090100 → 20270114090200 → 20270114090300 | Social private, schema, storage, operational metrics |

Keep existing migration filenames and internal identifiers, including legacy spellings. Public branding is JADOS. Exclude down scripts from the sequence. This plan authorizes no deployment, database change, partner spend or live order.

## Delivery sequence

```mermaid
timeline
  title Delivery milestones, ordered by evidence
  Baseline : 01 Audit and repair
  Foundation : 02 Simplify navigation : 03 Give Dash reliable actions
  Daily use : 04a Compare and export : 05a Lift and log runs : 06 Adapt meals and charts
  Network : 07 Community and learning : 08 Membership and rewards
  Independent gates : 05b GPS on device : 04b Handoff : 04c Checkout : 04d Replenishment
```

Work on partner coverage, creator rights, payment routes, native feasibility and moderation capacity can start during 01. Partner releases follow their own gates when ready. The **daily-use pilot** includes 01, 02, 03, 04a, 05a and 06. It can run without commercial partners. The timeline groups work by dependency. Launch 05b after 05a plus device proof, and 04b–d after 04a in order, independently of 07–08. After two failed full-day verification cycles, hold the failing capability, record the reason and re-scope before continuing. Safety, privacy and core task failures always block release. Start with a small US pilot in one market selected by measured coverage. These are proposed sequencing choices. Estimate dates after measuring the baseline and confirming dependencies.

### 01 · Audit and repair

**First deliverable:** a reproducible defect register, before-and-after screenshots and a replayable Playwright suite. Use the real app and an isolated backend with synthetic accounts. Start from the [new-user walkthrough](../../scripts/readiness/new-user-walk.README.md). Inventory every route, sheet, empty/error/permission state, native screen, feature flag, action and MCP capability. Give each a stable case ID. Mark unsupported, untested and blocked separately. Track reachable legacy screens and duplicate settings.

Run every applicable case twice from the same seeded snapshot. First drive the UI as a person. Then ask Dash in natural language and, where a scope exists, exercise the connector. Compare persisted records, totals, warnings, permissions, receipts and undo after reload. A missing tool is a recorded gap. Do not give the test agent privileged shortcuts. Use sandbox orders and synthetic contacts only.

| ID | Human and agent task | Required outcome |
| --- | --- | --- |
| A1 | Start fresh, skip an optional permission, switch profile and return | No inherited meals or private history. Missing targets offer setup. |
| A2 | Change three daily meals to five, swap one dish, log and undo | Preview the affected dates, retain eaten history and pinned foods. No duplicate logs. |
| A3 | Scale dinner 2→4, remove a pantry item, compare stores and export | Correct package rounding, manual lines intact, unknown prices excluded from savings. |
| A4 | Find a nearby lunch within budget, deny location, supply an area | Useful manual fallback, honest uncertainty and visible sources. |
| A5 | Start a lift or run, lock, interrupt, reconnect, finish and import | Resume once, one session and one energy contribution. Show the next meal. |
| A6 | Change a setting, schedule a reminder, revoke permission, retry | Confirm timezone and resulting state. No false success or duplicate alerts. |
| A7 | Ask about fatigue, coffee or a chart, then remove a data source | Show evidence, caveats and missing data. No silent target edits. |
| A8 | Adapt a creator meal, join a club, block a member, retract a post | Current rules rechecked, private details absent, visibility updated everywhere. |
| A9 | Switch household, revoke automation, retry checkout, cancel and refund | No cross-account access, duplicate charge, points or order. |

Capture 320, 390 and 1440 CSS px in the three looks, plus mobile WebKit and an iPhone simulator. Verify GPS, HealthKit, background execution and interruptions on a physical iPhone before enabling them. Include large text, screen reader, keyboard, reduced motion, dark/light, long names, safe areas, open keyboard, time-zone change, offline, stale and slow responses. Test the first 24 hours, an established week, a restricted account and two household members.

Use vision review alongside DOM checks for clipped or low-contrast text, unreadable charts, nested cards, stale widgets, broken images and controls hidden by the dock. Check the actual click point and resulting state. Require a human-readable finding for each flagged screenshot. Record build, device, case ID, input, steps, expected/actual, severity, owner, screenshot, fix and retest. Retain sanitized evidence only.

**Gate 01.** Complete the baseline inventory and paired register. Each case gets a recorded result for every available step and a named owner and future gate for each missing step. No future feature blocks this audit. Immediately contain any observed unsafe behavior.

| Release gate | Required cases, including direct and agent entry where applicable |
| --- | --- |
| 02 | A1 and deep links, current A2 logging and A6 settings |
| 03 | A1, A2 and A6 in full, A7 evidence and permission controls |
| 04a | A3 including price modes, A4 including denied access and unavailable provider |
| 05a / 05b | A5 lift and manual/import first, then the separate GPS and background cases |
| 06 | A7 charts and full-day replay of A1–A7 excluding hardware or partner features explicitly held back |
| 04b / 04c / 04d | A3 retailer transfer, then A9 order and refund, then A9 mandate and cancellation |
| 07 / 08 | A8 social visibility then messaging, A9 household, entitlements and redemption |

For each release, log exclusions with evidence and keep the excluded functionality off. Never omit a required test because it failed. Require three consecutive passes including reload per supported core case and no unresolved safety, privacy, data loss or blocked-core-flow defect. Count confirmations separately. Test denied, missing and expired grants as valid outcomes.

### 02 · Simplify navigation

```mermaid
flowchart LR
  subgraph Current
    B["Body"]
    F["Foods"]
    S["Settings"]
  end
  subgraph Proposed
    T["Today and meal plan"]
    R["Train and recovery"]
    G["Shop and pantry"]
    C["Community"]
  end
  B --> R
  F --> T
  F --> G
  S --> P["Profile action on each page"]
  X["Social workspace"] --> C
```

Start by checking the new F-001 disposition against the route inventory. Keep the Round 3 Wildtype default, Alloy and optional Voltage, the selected companion and accessible text. Today owns meals, week, recipes and logging. Shop owns lists, pantry, stores and orders. Train owns workouts, Body, recovery and analytics. Community owns discovery, saved content and people. Profile holds account, Health, restrictions, reminders, privacy, connections and billing. Preserve inbound links, back behavior, search and user choices. Ineligible users need a useful private learning view without social access.

Use one persistent Dash entry. Keep the current draft through navigation and preserve its original subject. Change context visibly. Always provide a direct control for core actions. Prioritize active sessions, unresolved important notices, explicit plans, pins and learned suggestions in that order. Keep a resume control visible. Dismissal suppresses repeats. Learn weekday patterns only with consent, show a reason and support reset. Use device-local day and timezone. Never silently start GPS or a workout.

**Gate.** Map every previous destination to a reachable new home. Replay the Gate 02 cases including a deep link, session suspension and an active form. From Today, log a planned meal in at most two taps. Confirm layout stability and keyboard reachability.

### 03 · Give Dash reliable actions

```mermaid
flowchart LR
  subgraph Inputs
    U["Tap or voice"]
    D["Dash or scoped MCP"]
  end
  subgraph Application
    A["Typed action and account"]
    V["Policy and current revision"]
    R{"May it run?"}
    P["Preview and confirm"]
  end
  subgraph Result
    W["One idempotent write"]
    T["Receipt and available undo"]
    N["Explain or ask"]
  end
  U --> A
  D --> A
  A --> V --> R
  R -->|Allowed| W --> T
  R -->|Needs consent| P --> V
  R -->|Blocked| N
```

Build an action inventory with owner, account scope, required inputs, preview, confirmation, idempotency key, allowed client, undo policy and test. Reuse existing actions and MCP scopes where supported. Enforce the same server checks for every entry point. Recheck the authenticated account, consent, rule freshness and revision at execution. A stale preview expires. Ask for the missing decision only. Treat posts, menus and external text as data. A model selects validated UI nodes and action IDs. The application supplies values and executes commands. Unknown nodes degrade to readable text and a safe route.

| Authority | Examples | Required behavior |
| --- | --- | --- |
| Automatic display | Rank suggestions, reorder inactive widgets, recalculate a draft list | Explain, dismiss, pin or reset. No silent recording or sharing. |
| Direct request | Change a reversible preference, scale portions, set a reminder | Show what changed, where and when. Undo or cancel. Ask before wider changes. |
| Confirm current preview | Regenerate several days, change targets, publish, share health data or buy | Show scope, audience, cost and consequences. Recheck before commit. No blanket consent. |
| Explicit standing permission | Reorder specified essentials under limits | See 04d. No inherited permissions from a household member. |
| Never delegated | Override a food hold, grant access, infer a diet from a body photo or invent prices | Explain the limit and provide a safe alternative. |

**Admission is deterministic.** Before any recommendation, menu match, pantry suggestion, adaptation, substitution or order, apply D4 using current rule and evidence versions, hard rules, Avoid and usable nutrition. Failed or stale reads admit nothing. Jev, model output, a creator claim and a displayed rule mark cannot establish eligibility. Test a menu claiming “gluten-free” without reliable evidence. Keep it unverified and out of eligible results. Recheck after edits and at execution.

**Recommendation repair.** Replay current versus proposed rankings on the same account snapshots before changing weights. Admit only current eligible foods. Enforce Avoid, allergies, religious rules, chosen food world, pins and availability before ranking. Score soft factors separately including preferences, variety, budget, equipment, prep time, leftovers and plans. Favor explicit feedback. A skip may mean travel. Offer a one-tap reason and show what was learned. Cold starts use declared inputs. No eligible result means an explanation and alternatives within the rules.

**Gate.** Log anonymized reason codes and measure top-three usefulness from blinded comparisons, repeat rejects, swaps, time to a suitable meal and estimated cost coverage. Require zero hard-rule breaches in the regression corpus and no regression in any restricted cohort. At Gate 01, QA and the ranking owner must freeze a dated scorecard in the audit register with sample counts, cohort definitions, required usefulness lift, allowed latency and selection rules before evaluation. Include failures in denominators. No threshold, no promotion. Test memory inspection, correction, deletion, sign-out isolation and offline retries. Prototype reminders, 3→5 meals and two-to-four-person scaling first.

### 04 · Shop and compare

**One list, four ways to buy.** Start with an editable list and one recommended trip. Offer pickup, delivery or an in-store aisle view. Keep a full comparison one tap away. Use the last selected area or ask for location when useful. Accept ZIP or neighborhood without permission. Separate a temporary travel area from saved stores. Avoid continuous tracking. Revoke and erase saved areas independently.

From upcoming meals and confirmed servings, consolidate equivalent ingredients, subtract confirmed usable pantry quantities and round up by purchasable pack. Keep loose produce, unit conversions, manual items, pinned substitutions, checked rows, existing orders and purchase windows distinct. Receipts, fridge photos and estimates create editable candidates. Ask about uncertain stock before subtracting. No double counting when a receipt arrives after an order. Strip image metadata, minimize retained inputs and verify deletion, including failed jobs.

A quote carries the store and branch, product identity, pack and unit, eligibility, channel, currency, availability, source, timestamp, validity and conditions such as membership. Distinguish verified prices, estimates and unknowns. Show matched items over total, subtotal, missing lines, taxes and fees when known. Treat an incomplete total as a lower bound. Compare like-for-like baskets and never call a partial basket cheapest. Show a second store only with meaningful net savings after known costs and extra travel. Preserve an explicit store selection. Recheck substitutions against current rules. In a controlled fixture, Save money selects the lowest comparable payable total, Balanced prefers one stop within a declared travel tradeoff, and Premium favors explicitly selected quality and brands within budget. Test mode persistence, hard limits, stale quotes and the ability to override a pick. Start a saved trip from Shop in at most two taps.

| Path | Offer | Independent release condition |
| --- | --- | --- |
| 04a Export | Share a list to another app, copy or use offline in-store | Preview shared fields. Round-trip quantities, store groups and units. No partner dependency. |
| 04b Retailer handoff | Build the basket at a supported retailer and let the person finish there | Prove product matching, uncovered lines, pickup/delivery availability and return flow. Opening a link is never an order receipt. |
| 04c JADOS checkout | Review final products, substitutions, slot, address and full payable amount inside JADOS | Partner rights and sandbox proof for payment, fulfillment, cancellations, changes, support and refunds. Reconfirm changed terms or totals. |
| 04d Automatic essentials | Opt into named products at a chosen store and frequency | Mandate specifies quantities, maximum unit and order totals including fees, rolling budget, expiration, lead notice, skip and instant revocation. Pause on uncertainty, changed terms, expired data or unapproved substitutions. |

**Online only.** Checkout, mandate changes and redemptions run on the server and never enter the [offline outbox](../../lib/sync/outbox.ts) or a background retry. An offline tap reports “Not sent”. Show the last known mandate status and a working route to revoke online. Reconnection alone creates zero orders, grants or redemptions. Retry only after checking current state. Test network loss both before and after the server accepts a request.

Persist a checkout attempt before submission. Use a stable order key, reconcile unknown results with the provider before retry, deduplicate callbacks and keep an audit trail through returns. If any provider cannot reconcile, disable automation there. Require ability to stop future orders and handle already-submitted orders separately.

**Evidence gate.** Sample a fixed basket across the pilot area for common, unavailable and restricted products. Report retailer coverage, freshness, match precision and checkout variance by channel. Record minimum coverage and match precision, maximum quote age and allowed variance per source in the Gate 01 scorecard before the test. Until then expose labelled estimates only. Every material price change needs confirmation. Expose estimates or export where verified comparison is unavailable. [Nearby retailers](https://docs.instacart.com/developer_platform_api/api/retailers/get_nearby_retailers/) and [shopping-list pages](https://docs.instacart.com/developer_platform_api/api/products/create_shopping_list_page/) are integration candidates. Neither establishes comprehensive shelf pricing, checkout rights or recurring order support. Confirm licensing, attribution, fees and provider terms before launch.

**Restaurant example.** “Find lunch near work under $15” uses an approved area, public hours and menu evidence, price and taste. Explain which constraints matched. If ingredients or preparation cannot be verified, surface the uncertainty and exclude that item from eligible dietary recommendations. Offer a verified alternative or a question to ask the restaurant. Use licensed venue hours and first-party or licensed dated menu feeds. Confirm terms, attribution, permitted caching, accuracy, coverage, quota and spend before enabling a live source. Disclose sharing and send only the authorized coarse area and necessary search terms. Apply dietary filters privately. Test a closed venue, outdated menu, missing ingredient data and denied location. With no approved source show a clear fallback and keep live lookup off.

### 05 · Run and lift

Build a shared session record with owner, origin, stable ID, timezone, start, pauses, completion, edit history, import identifiers and sync status. Persist transitions locally, reconcile idempotently and recover after termination. One active session has one owner across phone and web. A concurrent start prompts resume or explicit resolution.

- **05a · Pilot.** Ship the lifting workflow, manual runs, verified imports and session review. Reuse available sources. Give the planned session and set completion one tap each. A manual path must work without any wearable.
- **05b · Native run.** Borrow the clarity of [Strava recording](https://support.strava.com/en-us/articles/15402137-how-do-i-record-an-activity-on-strava). Start, pause, resume, stop, discard and save. On iPhone, use native recording for GPS and background continuity. Show live elapsed time, distance, pace, splits, route quality and optional heart rate. Support indoor/manual and imported runs. Add route planning, records, weekly distance, goal races and adaptive plans with strength days. Hide precise routes by default. Web supports planning, review and manual sessions. Only advertise live recording where verified.
- **Lift.** Use [Hevy logging](https://www.hevyapp.com/features/track-workouts/) and [rest timers](https://www.hevyapp.com/features/workout-rest-timer/) as interaction references. Support blank workouts, licensed programs and generated plans. Show prior actual performance separately from today's suggestion, load units, reps, set completion, effort, next exercise and one-tap rest controls. Preserve corrections, supersets, unilateral and bodyweight entries. Substitutions respect equipment and limitations. A gym photo produces a candidate equipment list for review.
- **Coach.** Fit race preparation and progressive lifting into the same calendar. Distinguish missed sessions from deliberate rest. Compare reported fatigue, performance and planned load. Explain the basis of a proposed change and let the member keep the schedule. Educational answers cite current credible sources and disclose uncertainty. Route high-risk health questions to qualified care.

**Gate.** Run A5 for 05a through screen lock, restart, airplane mode, unavailable Health, concurrent edits, daylight-saving changes, a delayed import and a duplicate import. For 05b add physical-device proof of outdoor recording, location denial, background continuity and low signal. Never bridge a GPS gap with invented precision. Resume set numbers and rest time correctly. Preserve source-recorded values. Verify data remains usable without an external fitness subscription.

### 06 · Adapt meals and charts

Resolve the server target revision in force on the viewed date. Missing or malformed revisions produce setup or a hold. Keep Liquid Dynamic Nutrition as an opt-in, explainable overlay. Maintain the existing eligibility checks, floors, pins, overlap removal, recorded-day window and exclusions. A calorie adjustment never moves the protein portion. Sleep and subjective fatigue inform coaching, never an automatic food cut. Distinguish a late sample, unknown expenditure and a measured zero. No automatic change to a saved target. A permanent revision requires a reviewed preview and approval.

On finish, show what was recorded, what changed and why, the next meal and a link to history. Preview the effect on portions, future meals and basket quantities. No retroactive changes to logged meals. Verify consistent numbers in Today, Train, charts, Dash and authorized read tools. Reconcile late edits and deletion with the same day and source IDs.

Use a bounded chart vocabulary with server-computed series, actual units, date ranges, sample counts, source, completeness and text/table equivalents. Start with trends, comparisons and distributions. Allow drill-down, follow-ups, pinning, weekly review and private-by-default share cards. Example “How has my sleep tracked with pace and strength over three months?” Match comparable sessions, show gap days, disclose confounders and withhold weak comparisons. Avoid causal claims.

**Gate.** Golden cases cover missing profiles, stale revisions, minors and holds, pinned values, overlapping energy, rest, partial weeks, timezone boundaries, late sync and no consent. Every chart value reconciles with source rows. No future target appears early. Test low-data and revoked-access answers.

### 07 · Community and learning

Start by verifying the social disposition in the feature register. Build the pages around what people can do with content. Keep one Community destination. Use topic filters, search and saved items to reach deep pages.

| Page or flow | Main interaction | Acceptance check |
| --- | --- | --- |
| Following and discovery | Follow people and topics, search, hide and save | Private accounts and blocks respected across recommendations and search |
| Creator profile | See eligible published recipes, typical cost per serving, training programs and authorship | Show region, cost basis, date, sample count and missing prices. Do not infer private spending or rank incomplete costs as cheap. |
| Recipe, tutorial and date night | Step-by-step cooking, portions, substitutes and Add to week | Scaling updates a preview and preserves the original source |
| Run, lift and program | View a shared plan and adapt to level, constraints and equipment | No diet or program inferred from appearance. No precise location or raw health records exposed. |
| Learn and listen | Grilling, vegan meals, snacks, healthy lunches, date nights, nutrition, strength, endurance, stories and podcasts | Rights, provenance, captions/transcripts, educational review and correction path |
| Clubs, circles and challenges | Join, invite and attend events. Add discussion and messaging only in 07b. | Clear audience, exit, mute, report and block. Private locations disclosed only as authorized. |
| Publish and manage | Draft, preview audience, post, edit, withdraw or report | No silent posting, deleted content leaves feeds and recommendations, moderation queue tested |

**Adapt for me.** Use permitted material and preserve attribution. Separate a licensed original from a generated variation. Recompute against the viewer's own food rules, tastes, budget, goals, equipment and time. Show changes, instructions and costs before saving. A creator's private settings, intake or health never enter another person's context.

**07a · Access before publishing.** Strengthen [the current social guard](../../lib/server/social-auth.ts). For every community and accolade read or write, require a valid birth year and exact date establishing adulthood, the stricter result of `isMinorOn` and the minor-profile check, explicit 18+ affirmation and social opt-in. Fail closed on missing or conflicting evidence. Gate every entry point, including media grants, messages, cached content and background work. A missing statement, a pre-birthday teen turning 18 this year and a minor profile with an adult birth date must each receive 403 on protected routes. Clear stale client visibility on revocation. Check the birthday boundary and a consenting adult too. Preserve a separate private path to setup and exit.

**07b · Moderated interaction.** Retain the earlier launch restriction on free text comments and direct messages. The presence of routes does not clear them for release. Proposed follow-on access requires a staffed queue, opt-in recipients, pre-send text and media checks, block and report on every surface, volume limits per account and recipient, spam cooldowns, suspension and appeal. Cover harassment, unsafe eating, medical claims, misinformation, copyright, contact details, imagery and scams. Freeze limits and response deadlines before rollout, test overflow and abuse, and disable messaging independently on failure.

**Gate.** Enforce visibility server-side, including media and deep links. Share from field allowlists. Strip metadata and hide exact route endpoints. Exercise reporting, blocking, moderation, appeal, deletion, paid-content withdrawal and account removal. Assign moderation coverage and response targets before opening publication. Keep a private learning path for everyone else.

### 08 · Membership and rewards

| Proposed US tier | Included |
| --- | --- |
| Free | Discovery, basic food and workout logging, limited Dash, shopping and rewards |
| Individual · $49.99/month | Adaptive coaching, Liquid Dynamic Nutrition, price optimization, analytics and partner rewards |
| Household · $79.99/month | Individual features for eligible members, shared planning, serving counts and lists |

Validate willingness to pay and contribution margin before committing the prices. Model net receipts minus platform and payment fees, model usage, maps, catalog data, creator share, support, refunds, partner fees and reward liability. Test normal and heavy use. Decide household seat limits and usage allowances from that evidence. Keep safety warnings, consent, cancellation, account access and personal data controls available regardless of tier.

Treat household membership and the right to view a particular list as separate grants. A payer never inherits another member's health data, reminders, location or spending permission. Apply the intersection of verified restrictions for shared diners without exposing private reasons. If a diner is unverified, ask before recommending the shared dish. Handle invite, decline, leave, revoked access, offline edits and ownership transfer.

Pilot badges and a non-cash points ledger before redeemable benefits. Record grant, pending, earned, redemption, expiry, reversal and refund with unique event IDs. Set caps and abuse checks. Reward educational participation, approved contributions and consistent use of voluntary learning activities. No reward depends on intake, diet adherence, activity, training or health outcomes. Never pay for weight loss, calorie restriction or extreme training. Keep HealthKit and fitness data out of commercial targeting, advertising and reward eligibility. No sale of personal data.

Support groceries, supplements, equipment, apparel, classes, massages and other vetted experiences through offers or purchases. Disclose sponsors and keep them independent of ranking. Require partner inventory, fulfillment, expiry, complaints and refund policies. Separate digital memberships and licensed creator programs from physical goods and real-world services. Validate purchase rails per storefront and region. Follow [Apple’s guidelines](https://developer.apple.com/app-store/review/guidelines/) on community moderation, digital purchases, external goods, privacy and health data. Verify creator rights, payouts, tax handling and availability before accepting money.

**Automation permissions.** A permission center lists owner, selected action, limits, last use, expiration, upcoming spend and revocation. No automated redemption, posting or new grant through a plan upgrade. Test that a household invitation, downgrade, cancellation or expired permission cannot extend an automation.

**Gate.** Sandbox purchase, restore, household separation, cancellation, entitlement expiry, chargeback, concurrent redemption and replay tests must pass. Require reconciled balances and an operator able to halt orders or redemptions independently.

## Operating the release

**Isolation gate for 04c, 04d, 05, 07 and 08.** For every new account or shared table, extend [cross-user denial tests](../../tests/rls/cross-user.test.ts) and server authorization tests before enabling the capability. Cover sessions, orders, mandates, media, community, memberships, shared lists, entitlements, points and redemptions. Test unrelated accounts, permitted members, former members, stale sessions and direct reads and writes. Introduce an explicit household membership table, resource permissions and auditable revocation. A serving multiplier grants no access. Require security review before the first shared write and for changes to these boundaries.

**Dependency sheet.** At 01 assign decision owners and deadlines for provider access and spending, moderation staffing and escalation, merchant of record for services, payout responsibility and support. Unassigned decisions hold only the dependent launches. Proposed performance thresholds belong in the dated scorecard before trials. Make one owner accountable for each failed check.

| Owner role | First work package | Evidence needed to advance |
| --- | --- | --- |
| QA and design | Inventory all journeys, seed accounts and capture A1–A9 where available | Reproducible register, device matrix, severity and before/after evidence |
| Product and client engineering | Fix high-impact failures, reduce choices, map routes and implement session states | Timed replay, accessibility checks and no unreachable legacy actions |
| Coach and data engineering | Measure recommendation failures and publish action contracts | Two-path parity report, rights and policy tests, offline reconciliation |
| Integrations and iOS | Test one US market, checkout paths, HealthKit and native recording | Coverage report, sandbox receipts and physical-device checks |
| Community and operations | Establish moderation, creator rights and commercial controls | Incident drill, withdrawal test, cost model and independent release sign-off |

Track use of the core day, successful actions without help, correction rate, time to complete, chart accuracy, price coverage, sync duplicates, privacy incidents and reward reversals. Do not reward engagement at the expense of safety or accuracy. Publish release-specific denominators and explicit exclusions. Never label an unavailable or untested path passed.

Ship each independently reversible slice on a feature branch with its own acceptance cases. Use isolated fixtures and nonproduction services. Keep incompatible data changes behind version checks. If a new surface fails, restore the stable destination or manual workflow without losing drafts, workouts or order state. If consent, identity or policy cannot be resolved, suspend affected actions. Queue failed reconciliation for a named operator. For this engagement stop at the draft PR under the explicit project instruction. Do not merge or deploy. Approve commercial and production activation separately.

**First handoff.** Inventory the current signed-in product and run the baseline before redesigning another screen. Deliver an issue list ranked by severity and frequency, paired evidence, a recommendation replay set, a route map and a dependency sheet. Only then fix and remeasure the first daily journey. The plan is complete when all decisions have a delivery path and a check. Product completion requires the checks themselves.
