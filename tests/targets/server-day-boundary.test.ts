// t24b: server target dating and active reads use the account's day (or plausible client day), never UTC.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerExpenditureTools } from "@/lib/mcp/expenditure-tools";
import { ACCOUNT_DAY_LAST_RESORT_ZONE, plausibleClientDay, resolveAccountDay as rad } from "@/lib/server/account-day";
import { recomputeDerivedTarget as rec } from "@/lib/server/target-recompute";
import { activeProfile } from "@/lib/server/targets";
import { latestEstimate } from "@/lib/server/expenditure";
import { fakeClient, settingsRow, staleTarget, USER } from "./_harness";

vi.mock("@/lib/server/admin", async () => (await import("@/tests/helpers/admin-fake")).adminModule);
const requireUser = vi.fn();
vi.mock("@/lib/server/auth", async () => ({
  ...(await vi.importActual<typeof import("@/lib/server/auth")>("@/lib/server/auth")),
  requireUser: (req: Request) => requireUser(req),
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
const { GET } = await import("@/app/api/targets/route");

const CITIES = [
  { zone: "America/Denver", before: "2026-10-06T05:30:00Z", after: "2026-10-06T06:30:00Z", utcDay: "2026-10-06" },
  { zone: "Pacific/Auckland", before: "2026-10-05T10:30:00Z", after: "2026-10-05T11:30:00Z", utcDay: "2026-10-05" },
] as const;
const [DENVER, AUCKLAND] = CITIES;
const two = () => [staleTarget({ id: "oct5", rev: 1, effective_from: "2026-10-05" }),
  staleTarget({ id: "oct6", rev: 2, effective_from: "2026-10-06" })];

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.stubEnv("HEALTH_TZ", "");
  vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("resolveAccountDay and server day boundaries", () => {
  it.each(CITIES)("dates resolveAccountDay, recompute, and activeProfile by stored zone: $zone", async (city) => {
    expect([rad({ purpose: "t", storedZone: city.zone, now: new Date(city.before) }),
      rad({ purpose: "t", storedZone: city.zone, now: new Date(city.after) })]).toEqual([
      { date: "2026-10-05", zone: city.zone, source: "account_zone" },
      { date: "2026-10-06", zone: city.zone, source: "account_zone" },
    ]);
    expect([new Date(city.before).toISOString().slice(0, 10), new Date(city.after).toISOString().slice(0, 10)])
      .toEqual([city.utcDay, city.utcDay]);
    const active = fakeClient(settingsRow({ time_zone: city.zone }), two());
    for (const [instant, day, id] of [[city.before, "2026-10-05", "oct5"], [city.after, "2026-10-06", "oct6"]]) {
      vi.setSystemTime(new Date(instant));
      const f = fakeClient(settingsRow({ time_zone: city.zone }), [staleTarget()]);
      expect([(await rec(f.client, USER)).status, f.writes[0].effective_from, (await activeProfile(active.client, USER))?.id])
        .toEqual(["written", day, id]);
    }
  });
  it("handles request zone, UTC last resort, plausible client day, travel, latestEstimate, and GET ?date=", async () => {
    const [auckA, denB, auckB] = [new Date(AUCKLAND.after), new Date(DENVER.before), new Date(AUCKLAND.before)];
    expect([rad({ purpose: "t", storedZone: null, requestZone: AUCKLAND.zone, now: auckA }),
      rad({ purpose: "t", storedZone: "Not/AZone", requestZone: AUCKLAND.zone, now: auckA }).source,
      rad({ purpose: "t", storedZone: DENVER.zone, requestZone: AUCKLAND.zone, now: auckA }).date])
      .toEqual([{ date: "2026-10-06", zone: AUCKLAND.zone, source: "request_zone" }, "request_zone", "2026-10-05"]);
    vi.stubEnv("HEALTH_TZ", DENVER.zone);
    expect(rad({ purpose: "GET /api/targets", now: denB }))
      .toEqual({ date: "2026-10-06", zone: ACCOUNT_DAY_LAST_RESORT_ZONE, source: "utc_last_resort" });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("GET /api/targets"));
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("last resort"));
    expect([rad({ purpose: "t", storedZone: AUCKLAND.zone, now: denB }).date,
      rad({ purpose: "t", storedZone: AUCKLAND.zone, clientDay: "2026-10-05", now: denB }),
      rad({ purpose: "t", storedZone: AUCKLAND.zone, clientDay: "2026-10-09", now: auckB }).source])
      .toEqual(["2026-10-06", { date: "2026-10-05", zone: null, source: "client_day" }, "account_zone"]);
    expect(["2026-10-04", "2026-10-06", "2026-10-03", "2026-10-07", "2026-02-30", "tomorrow"].map((d) => plausibleClientDay(d, auckB)))
      .toEqual(["2026-10-04", "2026-10-06", null, null, null, null]);
    vi.setSystemTime(denB);
    const travel = fakeClient(settingsRow({ time_zone: AUCKLAND.zone }), [staleTarget()]);
    await rec(travel.client, USER, { clientDay: "2026-10-05", requestZone: DENVER.zone });
    expect([travel.writes[0].effective_from, (await latestEstimate(fakeClient(settingsRow({ time_zone: DENVER.zone }), two()).client,
      USER)).localDate]).toEqual(["2026-10-05", "2026-10-05"]);
    requireUser.mockResolvedValue({ userId: USER, client: fakeClient(settingsRow({ time_zone: AUCKLAND.zone }), two()).client });
    const rd = async (q: string) => (await (await GET(new Request(`https://x.test/api/targets${q}`))).json()).target.id;
    expect([await rd(""), await rd("?date=2026-10-05"), await rd("?date=1999-01-01")]).toEqual(["oct6", "oct5", "oct6"]);
    vi.setSystemTime(auckA);
    const noZone = fakeClient(settingsRow({ time_zone: null }), [staleTarget()]);
    await rec(noZone.client, USER, { requestZone: AUCKLAND.zone });
    expect(noZone.writes[0].effective_from).toBe("2026-10-06");
  });
  it("get_targets and get_expenditure_status answer for the account's day, or with an error when its zone cannot be read", async () => {
    vi.setSystemTime(new Date(DENVER.before)); // 23:30 on the 5th in Denver, the 6th in UTC.
    const ask = async (name: string, { zone = DENVER.zone as string | null, readable = true, tables = {} } = {}) => {
      const { client } = fakeClient(settingsRow({ time_zone: zone }), two(), [], tables);
      const failed = { eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "secret_table is gone" } }) }) };
      const admin = { from: (table: string) => ({ ...client.from(table), select: (cols: string) =>
        cols === "time_zone" && !readable ? failed : client.from(table).select(cols) }) } as unknown as typeof client;
      let run: (args: object) => Promise<{ isError?: boolean; content: { text: string }[] }>;
      registerExpenditureTools({ registerTool: (n: string, _c: unknown, h: typeof run) => { if (n === name) run = h; } } as never, { userId: USER, admin });
      const { isError, content } = await run!({}); const body = JSON.parse(content[0].text);
      return isError ? body : body.target?.id ?? body.localDate;
    };
    const unavailable = { error: "unavailable" };
    expect([await ask("get_targets"), await ask("get_targets", { zone: null }), await ask("get_targets", { readable: false })])
      .toEqual(["oct5", "oct6", unavailable]);
    expect([await ask("get_expenditure_status"), await ask("get_expenditure_status", { zone: null }), await ask("get_expenditure_status", { readable: false })])
      .toEqual(["2026-10-05", "2026-10-06", unavailable]);
    const tables = { expenditure_estimates: [{ user_id: USER, local_date: "2026-10-04", status: "estimating" }] };
    expect(await ask("get_expenditure_status", { readable: false, tables })).toBe("2026-10-04"); // An estimate has its own date.
  });
});
