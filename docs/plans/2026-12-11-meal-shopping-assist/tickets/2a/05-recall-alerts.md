# 05: Recall alerts on list lines and pantry rows (S9)

**What to build:** `GET /api/shopping/recalls` flags a line or pantry row only when its catalog food has exactly one GTIN and that GTIN is in a recall from the last 365 days; the UI shows "Recall report" with "Check the lot and date on your package", the FDA scope text, reason, class, status, date and the FDA record link. Identities must be consistent; the parser rejects joined digit runs.

**Blocked by:** 04, 03.

**Status:** ready-for-agent

**Done when:** `pnpm vitest run tests/shopping/recall-alerts.test.ts` passes with the negatives first (brand and name only, two GTINs, bundled food, unlabelled digit run, `UPC 036000291452 2701`, conflicting identity, user food, report older than 365 days: no match) and one exact match alerting; no copy matches /\bRecalled\b|no recalls|recall-free/i.
