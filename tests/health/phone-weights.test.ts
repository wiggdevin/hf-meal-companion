/** The copy of a typed weight on this phone follows the server when another phone changed that day. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchDaily } from "@/lib/health-client";
import type { DailyHealthRow } from "@/lib/health/contract";
import { emptyDay } from "@/lib/health/daily";
import { LB_PER_KG, lbToKg } from "@/lib/health/units";
import { saveWeighIn } from "@/lib/health/weigh-in-client";
import { getDay, updateDay } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { account, okFetch, resetWeighInWorld, saveOffline, signOut, TZ } from "./weigh-in-harness";

const DAY = "2026-09-19", BEFORE = "2026-09-18", OTHER = "2026-09-17";
const row = (date: string, kg: number | null, kind = "manual"): DailyHealthRow =>
  ({ ...emptyDay(date), body_mass_kg: kg, provenance: kg === null ? {} : { body_mass: { kind, end: `${date}T07:00:00Z` } } });
const answer = (...days: DailyHealthRow[]) => Response.json({ days, sources: [] });
const read = (reply: () => Response | Promise<Response>, cache = true) => fetchDaily(account(), BEFORE, DAY, { fetchImpl: vi.fn(async () => reply()), cache });
const held = (date = DAY) => getDay(date)?.weightLb;
let told = 0;
beforeEach(async () => {
  await resetWeighInWorld(); told = 0;
  vi.stubGlobal("dispatchEvent", (e: Event) => { if (e.type === SYNCED_EVENT) told += 1; return true; });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("a day that another phone changed", () => {
  it("shows the newer weight, in the pounds that somebody typed", async () => {
    updateDay(DAY, { weightLb: 187.39 }); updateDay(BEFORE, { weightLb: 129 });
    await read(() => answer(row(BEFORE, lbToKg(128)), row(DAY, 58.1)));
    expect([held(BEFORE), held()]).toEqual([128, 58.1 * LB_PER_KG]);
  });
  it("tells the open page once, and nobody when nothing changed", async () => {
    updateDay(DAY, { weightLb: 180 });
    const days = () => answer(row(DAY, lbToKg(170)));
    await read(days); expect(told).toBe(1);
    await read(days); expect(told).toBe(1);
  });
  it("lets go of a weight that was taken back", async () => {
    updateDay(DAY, { weightLb: 180 });
    await read(() => answer(row(DAY, lbToKg(180))));
    await read(() => answer(row(DAY, null)), false);
    expect(held()).toBeUndefined();
  });
  it("does not bring a weight to a day that has none here", async () => {
    updateDay(BEFORE, { weightLb: 129 });
    await read(() => answer(row(BEFORE, lbToKg(129)), row(DAY, 58.1)));
    expect(getDay(DAY)).toBeUndefined();
  });
});

describe("a weight of this phone stays", () => {
  beforeEach(() => { updateDay(DAY, { weightLb: 180.004 }); });
  it.each([
    ["the server has the same grams", row(DAY, lbToKg(180.004))],
    ["the day has a scale", row(DAY, 58.1, "apple_healthkit")],
    ["the server never had it", row(DAY, null)],
    ["the answer is about another day", row(OTHER, 58.1)],
  ])("when %s", async (_why, day) => {
    await read(() => answer(day));
    expect([held(), told]).toEqual([180.004, 0]);
  });
  it("when the server does not answer", async () => {
    await read(() => { throw new TypeError("offline"); });
    await read(() => Response.json({ error: "unavailable" }, { status: 503 }));
    expect(held()).toBe(180.004);
  });
  it("while it waits to be sent", async () => {
    await saveOffline(DAY, 180.004);
    await read(() => answer(row(DAY, 58.1)));
    expect(held()).toBe(180.004);
  });
  it.each([["before the days were asked for", true], ["while they were on their way", false]])("when it was sent %s, and the answer is older", async (_when, first) => {
    let sent!: (r: Response) => void, days!: (r: Response) => void;
    const log = () => { updateDay(DAY, { weightLb: 171 }); return saveWeighIn(DAY, 171, { fetchImpl: vi.fn(() => new Promise<Response>((done) => { sent = done; })), tz: TZ }); };
    let saved = first ? log() : null;
    const reading = read(() => new Promise((done) => { days = done; }));
    saved ??= log();
    await vi.waitFor(() => expect([typeof sent, typeof days]).toEqual(["function", "function"]));
    sent(Response.json({ kg: 77.564 })); await saved;
    days(answer(row(DAY, lbToKg(180.004)))); await reading;
    expect(held()).toBe(171);
  });
  it("when an older answer comes after a newer one", async () => {
    let late!: (r: Response) => void;
    const older = read(() => new Promise((done) => { late = done; }));
    await read(() => answer(row(DAY, 58.1)));
    late(answer(row(DAY, lbToKg(150)))); await older;
    expect(held()).toBe(58.1 * LB_PER_KG);
  });
  it("when the person signed out meanwhile", async () => {
    await saveWeighIn(DAY, 180.004, { fetchImpl: okFetch(), tz: TZ });
    let days!: (r: Response) => void;
    const reading = read(() => new Promise((done) => { days = done; })).catch(() => null);
    await vi.waitFor(() => expect(typeof days).toBe("function"));
    signOut(); days(answer(row(DAY, 58.1))); await reading;
    expect(told).toBe(0);
  });
});
