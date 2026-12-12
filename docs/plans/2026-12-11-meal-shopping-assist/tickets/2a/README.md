# Phase 20 2a tickets

Source: `docs/specs/phase-20-meal-shopping-assist-2a.md` (Revision 2). Local markdown, one per file,
in dependency order. Three PRs: stores (01–03, migration A), recalls (04–05, migration B), cooking
(06–08, no migration).

```mermaid
flowchart LR
  T01[01 Saved stores S6] --> T02[02 Walk order S7]
  T01 --> T03[03 Shop by store S8]
  T04[04 Recall data S9] --> T05[05 Recall alerts S9]
  T03 --> T05
  T06[06 Cook mode R5]
  T07[07 Ingredient swap R6] --> T06b[swap shows in Cook]
  T06 --> T06b
  T08[08 Batch prep R8]
```

| # | Ticket | Blocked by | PR |
|---|---|---|---|
| 01 | Saved stores on the account (S6) | none | stores |
| 02 | Walk order per store, hand-set and suggested (S7) | 01 | stores |
| 03 | Shop by store (S8) | 01 | stores |
| 04 | Recall data: table and daily fetch (S9) | none | recalls |
| 05 | Recall alerts on list lines and pantry rows (S9) | 04, 03 (shares the list files) | recalls |
| 06 | Cook mode (R5) | none | cooking |
| 07 | Ingredient swap in a recipe (R6) | none; its swaps reach Cook once 06 is in | cooking |
| 08 | Batch prep (R8) | none | cooking |
