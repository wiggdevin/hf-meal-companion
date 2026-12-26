// @vitest-environment jsdom
// JG-017: longest 31-day series and Undo fit 1 minute of GET /api/foods/rules-version rate limit, twice.
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const enforceRateLimit = vi.hoisted(() => vi.fn<(k: string, limit: number, sec: number) => Promise<void>>());
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit }));
vi.mock("@/lib/server/auth", async (r) => ({ ...(await r<typeof import("@/lib/server/auth")>()),
  requireUser: async () => ({ userId: "person", client: {} }) }));

import { GET } from "@/app/api/foods/rules-version/route";
import { HttpError } from "@/lib/server/auth";
import { shiftCalendarDate } from "@/lib/dates/range";
import { act, applied, chicken, CHICKEN, DATE, freshPhone, line, meal, own, server, shown, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";

beforeEach(async () => { await freshPhone(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("JG-017: 31-day swap and Undo fit rules-version rate limit twice", async () => {
  const dates = Array.from({ length: 31 }, (_, i) => shiftCalendarDate(DATE, i));
  own({ "Oat bar": "allowed" }); for (const d of dates) await meal(d, line("Oat bar"));
  let reads = 0; server.onRules = () => { reads += 1; };
  const a = act("set_slot_meal", { date: undefined, dates, items: [chicken], title: "Chicken" });
  const tok = await applied(a, STAMP);
  expect(dates.every((d) => shown(d)[0] === `${CHICKEN} 150`)).toBe(true);
  expect(await undoSays(a, tok)).toBe("undone");
  expect(dates.every((d) => shown(d)[0] === "Oat bar 50")).toBe(true);
  expect(reads).toBeGreaterThanOrEqual(2 * dates.length);
  enforceRateLimit.mockImplementation(async (k) => { if (k === "rules-version:person") throw new HttpError(429, "rate_limited", "Too many reads."); });
  await GET(new Request("https://app.test/api/foods/rules-version"));
  const [, limit, seconds] = enforceRateLimit.mock.calls.find(([k]) => k === "rules-version:person")!;
  expect(seconds).toBe(60); expect(limit, `${reads} reads`).toBeGreaterThanOrEqual(2 * reads);
});
