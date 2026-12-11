# Phase 20 1a tickets

Source: `docs/specs/phase-20-meal-shopping-assist-1a.md` (Revision 3). The repo has no tracker
file, so the tickets are local markdown, one per file, numbered in dependency order. Branch:
`feat/shopping-assist-1a`.

```mermaid
flowchart LR
  T01[01 Sections] --> T03[03 Overrides]
  T02[02 Pricing module] --> T04[04 Price book]
  T03 --> T04
  T04 --> T05[05 Budget meter]
  T02 --> T05
  T05 --> T06[06 Shop mode]
  T01 --> T06
  T03 --> T06
  T04 --> T07[07 Recipe cost]
  T02 --> T07
  T06 --> T08[08 Rollout]
  T07 --> T08
```

| # | Ticket | Blocked by |
|---|---|---|
| 01 | Twelve sections and the curated section table (S1) | none |
| 01b | Hand-labelled section sample (independent labeller) | none |
| 02 | Pure pricing module (D3–D7) | none |
| 03 | Section overrides: migration, API, move a line (S2) | 01 |
| 04 | Price book storage, write functions and API (B1) | 02, 03 |
| 05 | Budget meter on the list and the preview (B2) | 02, 04 |
| 06 | Shop mode (S3) | 01, 03, 04, 05 |
| 07 | Recipe cost on recipe cards (R1) | 02, 04 |
| 08 | Rollout: code map, env, smoke, PR | all |
