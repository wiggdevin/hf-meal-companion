# 08 — Open questions for the owner

Each question stands alone. "Recommended" is the merged Claude + Neon view after GPT-6.2 Sol's
audit; the `Sol:` line under each question gives Sol's verdict. Phase 1a needs none of these answers
and can start now.

Decided without the owner, per Sol (no longer questions):
- **Body photos:** never. Cards are typographic with food photos only (fixed safety rule, 05 and 06).
- **Community placement:** a Community sub-tab under Foods for opted-in 18+ accounts, so the
  five-item dock (F-001) stays as it is.

## Q1. Reverse "Social features — rejected"?

Decides whether Phase 3 exists. Touches `docs/features.md` (Rejected list), a new decision record,
new opt-in `community_*` tables and a hosted public surface. Blast radius: moderation work, legal
exposure. You asked for a social sharing app, so A is recommended; Sol prefers B first.

- **A (Recommended)** Reverse it for an opt-in, 18+ community, built only after the 06 safeguards have tests and Q9 is answered.
- B Device-made share cards only (P1) to test demand; decide on a hosted community later.
- C Keep social rejected; no sharing beyond "Share my week".

Sol: DISAGREE. Choose B: start with device-made share cards and validate demand before a moderated, hosted community.

## Q2. First external price source after receipts?

Touches B9/B11, a vendor account and its terms. Free tiers and terms to verify first.

- **A (Recommended)** Kroger Product API (US, store-level prices) if the terms check passes and the private price book shows demand; Instacart cart handoff later.
- B Instacart first (delivery checkout over in-store comparison).
- C No retailer API; price book, receipts and crowd prices only.

Sol: AGREE, on condition that terms, coverage and price-book demand are verified first.

## Q3. Weight-loss milestones: how strict?

Touches A1, A2 and their tests. You asked for weight-loss accolades. Every option keeps the hard
guards: off for any rate hold (including eating disorder), off for minors, trend only, BMI floor,
non-weight milestones on by default.

- **A (Recommended)** Weight milestones as a separate opt-in, blocked above the lower of 1 % of body weight or 0.9 kg (2 lb) per week.
- B No weight milestones; non-weight milestones only (protein days, home-cooked meals, budget weeks, maintenance).
- C As A, but private only: weight milestones can never be shared or posted.

Sol: DISAGREE with any weight-loss reward. Sol's choice is B; it calls the pace limit a safety rule, not a preference.

## Q4. How does Shopping open beyond the allowlist?

Today it is allowlist-only (`RECIPE_PLANNING_USER_IDS`). Touches production env and support load.

- **A (Recommended)** Staged rollout after 1b: a small cohort first, with multi-account, safety, migration and rollback checks, then all accounts.
- B Open to all after 2b (receipts and better prices).
- C Open to all right after 1b with a 390 px smoke only.

Sol: AGREE with A (it was Sol's proposal; the earlier "one smoke test" option is now C).

## Q5. How much interaction at community launch?

Touches P9 and moderation staffing. Only matters if Q1 = A.

- **A (Recommended)** Fixed reactions only: Save, Made it, Helpful. No typed tips, comments or DMs.
- B Fixed reactions plus short typed tips (substitution, store, prep).
- C Free-text comments from day one.

Sol: AGREE with A (it was Sol's change; typed tips are still free-text moderation).

## Q6. How does the recipe catalog grow?

Touches R9 and cost.

- **A (Recommended)** Batches of 25 original, reviewed HF recipes toward 100+, plus private import for users' own. No release waits on the count.
- B License a commercial recipe dataset (recurring cost, mapping work).
- C Promote community recipes into the catalog after review.

Sol: AGREE with A (it was Sol's change from "100+ kitchen-tested as a Phase 2 dependency").

## Q7. Household shared list: allow an exception to account isolation?

S10 is the first feature where one account writes rows another reads. It changes F-044/F-048 and
needs a membership model. Claude proposed it; Neon did not cover it.

- **A (Recommended)** Yes, as its own release after private Shopping is stable, with invite, consent, revocation, denial tests and a security review.
- B Not now; keep every account fully isolated.
- C Yes, but only after the community launch.

Sol: AGREE with A (it was Sol's change from "Phase 2"); its authorization should not depend on the community.

## Q8. Public sharing: device-made cards or hosted links?

Touches P1 and Phase 3. A hosted link needs public hosting, an allowlisted payload, withdrawal and
deletion. Raised by Sol.

- **A (Recommended)** Device-made image cards through the share sheet now; hosted, revocable links only with the community (Phase 3).
- B Hosted, revocable links in release 2c.
- C No outside sharing beyond "Share my week".

Sol: raised this question; it did not audit these options.

## Q9. Who runs moderation?

Phase 3 cannot start without it. Touches cost, the admin queue and escalation (06). Raised by Sol.

- **A (Recommended)** You run the queue during a capped beta (at most 100 opted-in accounts), with a written runbook; review the load before opening wider.
- B A paid contract moderator from launch (new monthly cost).
- C No community until a moderator is funded.

Sol: AGREE that this must be decided before Phase 3; Sol named no option.
