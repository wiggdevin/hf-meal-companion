import { expect, it } from "vitest";
import { defaultPorts } from "@/lib/server/coach-ports";
import { makeQueryBuilder } from "./_helpers";
const now = "2026-10-11T03:00:00.000Z";
it.each([
  ["steps back from turn zone even when stored zone differs", "Pacific/Auckland", 7, "2026-10-03"],
  ["never uses the server UTC date", null, 1, "2026-10-09"],
])("recent gut notes window %s", async (_label, tz, days, expected) => {
  const gte: unknown[] = [];
  const from = (t: string) => makeQueryBuilder((s) => {
    for (const f of s.filters) if (f.op === "gte") gte.push(f.val);
    return { data: s.mode === "maybeSingle" ? (t === "user_settings" ? { time_zone: tz } : null) : [], error: null };
  }, t);
  const db = { from, rpc: async () => ({ data: null, error: null }) } as never;
  await defaultPorts(db, db, () => "id", { tz: "America/Denver", date: "2026-10-10", now }).recentGut("u1", days);
  expect(gte).toEqual([expected]);
});
