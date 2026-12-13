# JADOS plan audit · 12 December 2026

An independent Claude Opus 5.5 review at high effort examined the first draft of the [master plan](../plans/2026-12-12-jados-master-plan.md) against upgrade branch `26af5e7`. Draft SHA-256 `01bd3d03667c2661af1ac7c941b7c189a7698a4b3a5a7c3570f545c5e6048a1e`.

**Original verdict — revise before execution.** Audit and repair could start. Navigation and community had blockers. Opus reported two blockers, nine warnings and six minor findings. The author checked the evidence and revised the plan once. This is a disposition record. Opus has not issued a second verdict and the application itself has not passed these gates.

| ID | Finding | Resolution in the revised plan |
| --- | --- | --- |
| B1 | Earlier social rules conflict with the workspace and access guard | 07a requires exact age, minor profile, explicit affirmation and opt-in. Keep launch restrictions and add 07b moderation and denial tests. The guard still needs implementation verification. |
| B2 | Missing decisions and conflicting F-001 and social records | Added [JQ1–JQ20 and round votes](../decisions/2026-12-12-jados-product-decisions.md) and corrected [the feature register](../features.md). |
| W3 | Ambiguous pilot and unbounded retries | 01–03, 04a, 05a, 06. Hold and re-scope after a second failed cycle. Partner gates run independently. |
| W4 | GPS on pilot critical path | 05a covers lifting and manual/imported runs. 05b requires separate physical-device GPS proof. |
| W5 | Baseline requires future capabilities | 01 inventories available steps and gaps. Subsequent gates own specific A1–A9 cases and tap budgets. |
| W6 | Missing modes, automation and restaurant checks | 04 tests all modes, source and area consent. 08 tests grant boundaries and lifecycle. |
| W7 | Menu and creator claims could bypass deterministic admission | 03 requires D4 with current rule and evidence versions, with stale data and unsupported claims denied. |
| W8 | Consistency rewards ambiguous | 08 limits consistency rewards to voluntary learning. Health, fitness and intake are excluded. |
| W9 | Household writes and new records change account isolation | Cross-user matrix for 04c, 04d, 05, 07 and 08. Membership and security review precede any sharing. |
| W10 | Offline replay might place orders | 04 excludes checkout, mandates and redemption from offline operations. Require zero automatic retries on reconnect. |
| W11 | Migration inventory incomplete | Starting evidence lists ten forward migrations in order. Applied state remains unverified. |
| N12–13 | Navigation transition and Profile unclear | Revised steady state copy and topology. Profile sits outside the four destinations. |
| N14 | Legacy naming | JADOS in the UI. Keep versioned file, wire and database names compatible. |
| N15 | Roadmap path nonportable | Link the adjacent HTML in the repo. Put machine paths in the handoff. |
| N16 | Default landing policy conflicts with this engagement | Follow the explicit instruction to stop at draft PR. No merge. |
| N17 | Open thresholds and commercial ownership | Gate 01 freezes a scorecard. Dependent launches require named owners, budgets, moderation and payment accountability. |

## Scope and evidence

The reviewer checked repository documents and selected source files, including [social authorization](../../lib/server/social-auth.ts), [older safeguards](../plans/2026-12-11-meal-shopping-assist/06-safety-privacy.md), [navigation](../../components/dock/TabCapsule.tsx) and migration names. The review did not exercise app flows, query production or validate vendor contracts. The roadmap is a separate explanatory artifact.

After revision the author matched all 20 decision rows, verified 34 local links across the plan, decisions and audit, parsed all four Mermaid diagrams, checked the nine journey IDs, eight workstreams and four checkout paths, and verified the order of ten forward migrations. The offline HTML self-check passed. The feature documentation check passed with 163 rows and zero architecture path problems. These checks cover the documents only. Forward migration counts describe the branch snapshot, never production state.
