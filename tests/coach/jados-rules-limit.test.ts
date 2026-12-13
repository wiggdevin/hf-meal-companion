// @vitest-environment jsdom
/**
 * JG-017: Dash asks for the rules again before each date it writes, so the longest series and its
 * Undo must fit the limit of `GET /api/foods/rules-version`. The reads are counted on the real
 * dispatcher; the limit is the one the real route asks for.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const enforceRateLimit = vi.hoisted(() => vi.fn<(key: string, limit: number, seconds: number) => Promise<void>>());
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit }));
vi.mock("@/lib/server/auth", async (real) => ({ ...(await real<typeof import("@/lib/server/auth")>()),
  requireUser: async () => ({ userId: "person", client: {} }) }));

import { GET } from "@/app/api/foods/rules-version/route";
import { HttpError } from "@/lib/server/auth";
import { act, applied, chicken, CHICKEN, freshPhone, line, meal, own, server, shown, undoSays } from "./fixtures/jados-phone";
import { STAMP } from "./fixtures/rules-stamp";

beforeEach(async () => { await freshPhone(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("JG-017: the longest swap and its Undo fit one minute of rules reads, twice", async () => {
  const dates = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
  own({ "Oat bar": "allowed" });
  for (const date of dates) await meal(date, line("Oat bar"));
  let reads = 0;
  server.onRules = () => { reads += 1; };
  const action = act("set_slot_meal", { date: undefined, dates, items: [chicken], title: "Chicken" });
  const token = await applied(action, STAMP);
  expect(dates.every((date) => shown(date)[0] === `${CHICKEN} 150`)).toBe(true);
  expect(await undoSays(action, token)).toBe("undone");
  expect(dates.every((date) => shown(date)[0] === "Oat bar 50")).toBe(true);
  expect(reads).toBeGreaterThanOrEqual(2 * dates.length); // the rules are still asked for each date

  // Refused at the person's own limit, so the route reads nothing more.
  enforceRateLimit.mockImplementation(async (key) => { if (key === "rules-version:person") throw new HttpError(429, "rate_limited", "Too many reads."); });
  await GET(new Request("https://app.test/api/foods/rules-version"));
  const [, limit, seconds] = enforceRateLimit.mock.calls.find(([key]) => key === "rules-version:person")!;
  expect(seconds).toBe(60);
  expect(limit, `${reads} reads`).toBeGreaterThanOrEqual(2 * reads);
});
