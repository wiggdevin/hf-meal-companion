# 08 — Open questions for the owner

Each question stands alone. "Recommended" is the merged Claude + Neon view. GPT-6.2 Sol's audit
notes follow each question. Phase 1a needs none of these answers and can start now.

## Q1. Reverse "Social features — rejected"?

Decides whether Phase 3 exists. Touches `docs/features.md` (Rejected list), a new decision record,
and new opt-in `community_*` tables. Blast radius: new public surface, moderation work, legal
exposure. Neon and Claude both recommend A.

- **A (Recommended)** Reverse it for an opt-in, 18+ community, built only after the 06 safeguards have tests.
- B Allow one-way sharing only (image card and link, P1); keep the in-app feed rejected.
- C Keep social rejected; no sharing beyond "Share my week".

## Q2. Body photos on accolades?

Touches A4–A7 and moderation scope. Neon and Claude both recommend A.

- **A (Recommended)** No body photos. Typographic card, axis-free sparkline, optional food photos.
- B Allow body photos behind a blur, an extra opt-in and human review of every post.
- C Accolades stay private; share sheet only, never in the feed.

## Q3. First external price source after receipts?

Touches B9/B11, a vendor account and its terms. Free tiers to verify first. Neon recommends A; Claude agrees.

- **A (Recommended)** Kroger Product API (US, store-level prices), Instacart cart handoff later.
- B Instacart first (delivery checkout over in-store comparison).
- C No retailer API; price book, receipts and crowd prices only.

## Q4. Safe-pace limit for weight-loss milestones?

Touches A2 and its tests. Neon proposed 1.25 % of body weight per week; Claude proposed 1 %.
Either value gets a review against published guidance before Phase 2 ships.

- **A (Recommended)** 1 % of body weight per week, averaged over the 4-week trend.
- B 1.25 % per week (Neon's figure).
- C 0.75 % per week (most cautious; blocks more real milestones).

## Q5. When does Shopping open to all accounts?

Today it is allowlist-only (`RECIPE_PLANNING_USER_IDS`). Touches production env and support load.

- **A (Recommended)** After Phase 1b passes its done check and a 390 px QA smoke.
- B After Phase 2 (receipts and 100+ recipes).
- C Now, before Phase 1a.

## Q6. Where does the community live in the app?

Touches the five-item dock (DESIGN.md, F-001). Only matters if Q1 = A.

- **A (Recommended)** A Community sub-tab under Foods, shown only to opted-in 18+ accounts.
- B A sixth dock item for opted-in accounts.
- C A separate web app on the same sign-in.

## Q7. How much interaction at community launch?

Touches P9 and moderation staffing. Only matters if Q1 = A.

- **A (Recommended)** Save, Made it, Helpful, short typed tips. No free-text comments, no DMs.
- B Free-text comments from day one.
- C Read-only curated feed first; no user posts.

## Q8. How does the recipe catalog grow?

Touches R9 and cost.

- **A (Recommended)** Write and kitchen-test 100+ original HF recipes, plus private import for users' own.
- B License a commercial recipe dataset (recurring cost, mapping work).
- C Promote community recipes into the catalog after review.

## Q9. When is the household shared list built?

Touches S10, the first cross-account write. Claude proposed it; Neon did not cover it.

- **A (Recommended)** Phase 2, after its own security review.
- B Phase 1b.
- C After the community launch.
