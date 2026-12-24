import { afterEach, beforeEach, expect, it, vi } from "vitest";

const account = vi.hoisted(() => ({ zone: null as string | null, reads: 0 }));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/lib/server/auth", async (original) => ({ ...await original<object>(), requireUser: async () => ({ userId: "u", client: {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { account.reads += 1; return { data: { time_zone: account.zone }, error: null }; } }) }) }),
} }) }));
vi.mock("@/lib/server/dynamic-nutrition", () => ({
  dynamicNutritionFor: async (_client: unknown, _user: string, { date, today, zone }: Record<string, unknown>) => ({ date, today, zone }),
}));
const { GET } = await import("@/app/api/nutrition/dynamic/route");
const ask = async (query: string, zone: string | null) => {
  account.zone = zone; account.reads = 0;
  return (await GET(new Request(`http://x/api/nutrition/dynamic?date=2026-12-09${query}`))).json();
};

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T08:00:00.000Z") }); // 10 pm on the 9th in Honolulu.
  vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("reads the day in the account's zone when the phone names its day and no usable zone", async () => {
  for (const tz of ["", "&tz=", "&tz=Mars/Olympus_Mons"]) {
    expect(await ask(`&today=2026-12-09${tz}`, "Pacific/Honolulu")).toEqual({ date: "2026-12-09", today: "2026-12-09", zone: "Pacific/Honolulu" });
  }
  expect(console.warn).not.toHaveBeenCalled();
  expect((await ask("&today=2026-12-09", null)).zone).toBe("UTC");
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("dynamicNutrition has no account or request zone")); // The last resort is logged.
});
it("keeps the phone's zone first, and the account's day when the phone names none", async () => {
  expect([await ask("&today=2026-12-09&tz=America/Denver", "Pacific/Honolulu"), account.reads]).toEqual([{ date: "2026-12-09", today: "2026-12-09", zone: "America/Denver" }, 0]);
  expect(await ask("", "Pacific/Honolulu")).toEqual({ date: "2026-12-09", today: "2026-12-09", zone: "Pacific/Honolulu" });
  // Another zone in the request does not mix: the day and its progress are both the account's.
  expect(await ask("&tz=America/Denver", "Pacific/Honolulu")).toEqual({ date: "2026-12-09", today: "2026-12-09", zone: "Pacific/Honolulu" });
  expect(await ask("&tz=America/Denver", null)).toEqual({ date: "2026-12-09", today: "2026-12-10", zone: "America/Denver" });
});
