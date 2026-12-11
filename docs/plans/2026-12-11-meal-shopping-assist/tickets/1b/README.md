# Phase 20 1b tickets

Source: `docs/specs/phase-20-meal-shopping-assist-1b.md` (Revision 1). Local markdown, one per
file, in dependency order. Branch: `feat/phase-1b-shopping`. No migration.

```mermaid
flowchart LR
  T01[01 Panels S4] --> T02[02 Aisle chips S5]
  T01 --> T03[03 Value B3]
  T01 --> T04[04 Pantry B4]
  T01 --> T05[05 Cook from what you have R2]
  T06[06 Recipe chips R4]
  T07[07 Taste R3]
```

| # | Ticket | Blocked by |
|---|---|---|
| 01 | One panel at a time: List · Plan · Pantry · Budget (S4) | none |
| 02 | Aisle jump chips (S5) | 01 |
| 03 | Cost per 100 g and per 30 g protein (B3) | 01 |
| 04 | Pantry savings and near-expiry prompt (B4) | 01 |
| 05 | Cook from what you have (R2) | 01 |
| 06 | Recipe filter chips (R4) | none |
| 07 | Taste values in recipe search and the planner (R3) | none |
