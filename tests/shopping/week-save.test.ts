// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountChanged, bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { defaultSettings, defaultStore, saveStore } from "@/lib/store";
import { defaultShoppingDraft } from "@/lib/shopping/contracts";
import type { ShoppingLine, ShoppingPeriod } from "@/lib/shopping/types";
import { lineDraft, periodDraft } from "@/lib/shopping/validation";
import { DELIVERY_MAX, deliveryServices, directionsUrl } from "@/lib/shopping/week/delivery";
import { newShoppingDraft } from "@/lib/shopping/week/draft";
import { AREA_MAX, COUNTRIES, PLACES, saveArea, savedArea, savedCountry } from "@/lib/shopping/week/places";
import { newSaveJob, saveWeek, type SaveJob, type SavePorts, type WeekPick } from "@/lib/shopping/week/save";
import { TEST_USER } from "@/tests/helpers/account";
import { source as sourceSchema } from "@/lib/shopping/validation";

const LIST = "00000000-0000-4000-8000-0000000000f1", OTHER = "22222222-2222-4222-8222-222222222222";
const DRAFT = defaultShoppingDraft("2026-12-07", "UTC");
const pick = (name: string, over: Partial<WeekPick> = {}): WeekPick => ({ name, note: null, suggested: true, identity: null, ...over });
const PICKS = ["Oats", "Rice", "Kale"].map((n) => pick(n));
const saved = (name: string) => ({ name }) as ShoppingLine;
const ports = () => ({
  create: vi.fn<SavePorts["create"]>(async () => ({ id: LIST }) as ShoppingPeriod),
  add: vi.fn<SavePorts["add"]>(async (_list, name) => saved(name)),
});
type Ports = ReturnType<typeof ports>;
const refuse = (p: Ports, name: string, cause: unknown = new Error("503")) =>
  p.add.mockImplementation(async (_list, n) => { if (n === name) throw cause; return saved(n); });
let account: AccountHandle;
beforeEach(() => { window.localStorage.clear(); unbindAccount(); account = bindAccount(TEST_USER); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); unbindAccount(); });

describe("saveWeek", () => {
  const save = (job: SaveJob, p: Ports, over: Partial<Parameters<typeof saveWeek>[0]> = {}) =>
    saveWeek({ account, job, draft: DRAFT, picks: PICKS, storePlaceId: "node/1", ports: p, ...over });
  const idsOf = (p: Ports, name: string) => p.add.mock.calls.filter((c) => c[1] === name).map((c) => c[2]);

  it("makes one list when the first try fails, asking with the same id for the same list", async () => {
    const p = ports(), job = newSaveJob(null);
    p.create.mockRejectedValueOnce(new Error("offline"));
    await expect(save(job, p)).rejects.toThrow("offline");
    expect(p.add).not.toHaveBeenCalled();
    expect(await save(job, p)).toEqual({ periodId: LIST, failed: [], block: null });
    const [first, second] = p.create.mock.calls;
    expect([second[1], second[2], p.create.mock.calls.length]).toEqual([first[1], account, 2]);
    const q = ports(), changed = newSaveJob(null);
    q.create.mockRejectedValueOnce(new Error("offline"));
    await save(changed, q).catch(() => null); await save(changed, q, { draft: { ...DRAFT, people: 3 } });
    expect(q.create.mock.calls[1][1]).not.toBe(q.create.mock.calls[0][1]);
  });
  it("sends which meals a food is for, in words that the server takes", async () => {
    const source = { localDate: "2026-12-07", slotId: "meal-2", recipeId: null, recipeRevisionId: null, ingredientSeq: 1, batchId: null, requiredGrams: null, amount: { qty: 3.5, unit: "cup", cooked: true as const } };
    const p = ports(), picks = [pick("Rice", { note: "About 3.5 cups cooked · 1 meal", sources: [source] }), pick("Oats", { sources: [] })];
    await save(newSaveJob(LIST), p, { picks });
    expect(p.add.mock.calls.map((c) => c[4]?.sources)).toEqual([[source], undefined]);
    expect(sourceSchema.parse(source)).toEqual(source);
    for (const amount of [{ qty: 0, unit: "cup" }, { qty: 1, unit: "" }, { qty: 1, unit: "cup", cooked: false }]) expect(sourceSchema.safeParse({ ...source, amount }).success).toBe(false);
  });
  it("sends only the missing foods again, with the same id, and names what failed", async () => {
    const p = ports(), job = newSaveJob(null), onProgress = vi.fn();
    refuse(p, "Rice");
    expect(await save(job, p, { onProgress })).toEqual({ periodId: LIST, failed: [PICKS[1]], block: null });
    expect(onProgress).toHaveBeenLastCalledWith(2);
    p.add.mockImplementation(async (_list, name) => saved(name));
    expect((await save(job, p, { onProgress })).failed).toEqual([]);
    expect(onProgress).toHaveBeenLastCalledWith(3);
    const ids = idsOf(p, "Rice");
    expect([p.create.mock.calls.length, idsOf(p, "Oats").length, idsOf(p, "Kale").length, ids.length, new Set(ids).size]).toEqual([1, 1, 1, 2, 1]);
    expect(new Set(p.add.mock.calls.map((c) => c[2])).size).toBe(3);
    await save(job, p);
    expect(p.add).toHaveBeenCalledTimes(4);
  });
  it.each([
    ["store", { storePlaceId: "node/2" }],
    ["note", { picks: [pick("Rice", { note: "About 2 lb · 3 meals" })] }],
    ["choice", { picks: [pick("Rice", { suggested: false })] }],
  ])("asks with a new id when the %s changed", async (_what, over) => {
    const p = ports(), job = newSaveJob(null);
    refuse(p, "Rice"); await save(job, p); await save(job, p, over);
    const ids = idsOf(p, "Rice");
    expect([ids.length, new Set(ids).size]).toEqual([2, 2]);
  });
  it("adds to the open list without making another", async () => {
    const p = ports();
    expect((await save(newSaveJob("open-list"), p)).periodId).toBe("open-list");
    expect([p.create.mock.calls.length, p.add.mock.calls.every((c) => c[0] === "open-list" && c[3] === account)]).toEqual([0, true]);
  });
  it("says why nothing can be saved when the list or the store was removed on another device", async () => {
    const answer = (status: number) => async () => Response.json({ error: "gone" }, { status });
    const many = Array.from({ length: 30 }, (_, i) => pick(`Food ${i}`)), over = { ports: undefined, picks: many };
    const send = vi.fn(answer(404)); vi.stubGlobal("fetch", send);
    const gone = await save(newSaveJob(LIST), ports(), over);
    expect([gone.block, gone.failed.length, send.mock.calls.length < 10]).toEqual(["list_gone", 30, true]);
    vi.stubGlobal("fetch", vi.fn(answer(422)));
    expect((await save(newSaveJob(LIST), ports(), over)).block).toBe("store_gone");
    expect((await save(newSaveJob(LIST), ports(), { ...over, storePlaceId: null })).block).toBeNull();
  });
  it("stops when the account changes, before and during the foods", async () => {
    const p = ports();
    p.create.mockImplementation(async () => { bindAccount(OTHER); return { id: LIST } as ShoppingPeriod; });
    await expect(save(newSaveJob(null), p)).rejects.toBeInstanceOf(AccountChanged);
    expect(p.add).not.toHaveBeenCalled();
    account = bindAccount(TEST_USER);
    const q = ports(), many = Array.from({ length: 30 }, (_, i) => pick(`Food ${i}`));
    refuse(q, "Food 0", new AccountChanged());
    await expect(save(newSaveJob(LIST), q, { picks: many })).rejects.toBeInstanceOf(AccountChanged);
    expect(q.add.mock.calls.length).toBeLessThan(10);
  });
  it("tells the server which foods the app suggested, in a line the server takes", async () => {
    const send = vi.fn(async (_url: string, init: RequestInit) => {
      const { line } = JSON.parse(String(init.body)) as { line: object };
      return Response.json({ line: { id: "l", periodId: LIST, revision: 1, ...line }, created: true }, { status: 201 });
    });
    vi.stubGlobal("fetch", send);
    const picks = [pick("Oats", { note: "About 1 lb · 2 meals" }), pick("Kale", { suggested: false })];
    await saveWeek({ account, job: newSaveJob(LIST), draft: DRAFT, picks, storePlaceId: "node/1" });
    await saveWeek({ account, job: newSaveJob(LIST), draft: DRAFT, picks: [pick("Salt", { suggested: false })], storePlaceId: null });
    const lines = send.mock.calls.map(([, init]) => (JSON.parse(String(init.body)) as { line: Record<string, unknown> }).line);
    expect(lines.map((l) => [l.name, l.purchaseConversionStatus, l.note, l.storePlaceId])).toEqual([
      ["Oats", "estimated", "About 1 lb · 2 meals", "node/1"], ["Kale", "unknown", null, "node/1"], ["Salt", "unknown", null, undefined]]);
    for (const line of lines) expect(lineDraft.safeParse(line).success).toBe(true);
  });
});

describe("places", () => {
  it("keeps one area for each account and still reads the older one", () => {
    window.localStorage.setItem("shopping-location:u1", "94110");
    expect([savedArea("u1"), savedArea("u2")]).toEqual(["94110", ""]);
    saveArea("u1", "  Oakland  ", "US"); saveArea("u2", "x".repeat(AREA_MAX + 20), "FR");
    expect([savedArea("u1"), savedArea("u2").length, savedArea("u3")]).toEqual(["Oakland", AREA_MAX, ""]);
    expect([savedCountry("u1"), savedCountry("u2"), savedCountry("u3")]).toEqual(["US", null, null]);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    expect([savedArea("u1"), savedCountry("u1"), saveArea("u1", "Reno", "US")]).toEqual(["", null, undefined]);
  });
  it("gives a rounded location, and tells a no from no answer", async () => {
    type Geo = (ok: (p: object) => void, bad: (e: { code: number }) => void) => void;
    const locate = (getCurrentPosition?: Geo) => {
      vi.stubGlobal("navigator", getCurrentPosition ? { geolocation: { getCurrentPosition } } : {}); return PLACES.locate();
    };
    expect([await locate((ok) => ok({ coords: { latitude: 37.759865, longitude: -122.414798 } })), await locate((_ok, bad) => bad({ code: 1 })),
      await locate((_ok, bad) => bad({ code: 3 })), await locate()]).toEqual([{ lat: 37.76, lon: -122.41 }, "denied", null, null]);
  });
});

describe("delivery and directions", () => {
  it("puts the store's own service first, only where it runs", () => {
    const ids = (country: string | null, store: string | null) => deliveryServices(country, store).map((s) => s.id);
    for (const [store, id] of [["Costco Wholesale", "costco"], ["Walmart Supercenter", "walmart"], ["Kroger", "kroger"], ["King Soopers", "kroger"],
      ["SuperTarget", "target"], [" Whole Foods Market", "amazon"]]) expect(ids("US", store)[0], store).toBe(id);
    expect([ids("US", "Alder Market"), ids("US", null)]).toEqual([["instacart", "ubereats", "doordash"], ["instacart", "ubereats", "doordash"]]);
    expect(ids("CA", "Costco Wholesale")).not.toContain("costco");
    expect([ids("GB", "Alder Market"), ids("FR", "Alder Market"), ids(null, "Alder Market")]).toEqual([["ubereats"], [], []]);
  });
  it("offers one to four in every country the app asks about, by secure links to each service's front page", () => {
    for (const country of COUNTRIES) for (const store of [null, "Costco", "Whole Foods Market"]) {
      const rows = deliveryServices(country, store);
      expect([rows.length > 0, rows.length <= DELIVERY_MAX, new Set(rows.map((r) => r.id)).size], country).toEqual([true, true, rows.length]);
      for (const { url } of rows) expect([new URL(url).protocol, new URL(url).pathname, new URL(url).search]).toEqual(["https:", "/", ""]);
    }
    expect(DELIVERY_MAX).toBe(4);
  });
  it("puts only the store's place in the directions link", () => {
    const url = new URL(directionsUrl({ lat: 37.7695, lon: -122.4155 }));
    expect([url.protocol, Object.fromEntries(url.searchParams)]).toEqual(["https:", { api: "1", destination: "37.7695,-122.4155" }]);
  });
});

describe("a new list", () => {
  it("runs from today for a week, for one person, with the effort from the diet settings", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 7, 12) });
    const draft = newShoppingDraft();
    expect(draft).toMatchObject({ startDate: "2026-12-07", endDate: "2026-12-13", people: 1, effort: "standard", budgetAmount: null });
    expect(periodDraft.safeParse(draft).success).toBe(true);
    const effort = (cookingEffort: string) => {
      saveStore({ ...defaultStore(), settings: { ...defaultSettings(), dietPrefs: { flags: [], lifestyle: { cookingEffort } } as never } });
      return newShoppingDraft().effort;
    };
    expect(["none", "minimal", "full"].map(effort)).toEqual(["none", "minimal", "standard"]);
  });
});
