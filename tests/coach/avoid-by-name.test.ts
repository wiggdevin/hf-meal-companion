/** Avoid/Eats marks widen across same-base-name catalog rows, write one normalized mark, and guard Undo against newer marks. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountHandle } from "@/lib/device/account";
import { groundActions } from "@/lib/coach/ground";
import type { FoodHit } from "@/lib/coach/executors";
import { SAME_NAME_CAP, baseFoodName, sameBaseName } from "@/lib/foods/base-name";
import { sameBaseNameFoodIds, sameNameRefIds } from "@/lib/server/catalog-names";
import { defaultStore, saveStore } from "@/lib/store";
import { resetTestAccount } from "@/tests/helpers/account";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { stubLocalStorage } from "./_w4c1_helpers";

const mocks = vi.hoisted(() => ({
  currentPrefStatus: vi.fn(), setFoodMembership: vi.fn(), membership: vi.fn((): unknown => undefined),
  reserveFoodMembershipIntent: vi.fn(() => ({})), isLatestFoodMembershipIntent: vi.fn(() => true),
  getFoods: vi.fn(() => ({})), setFoodStatus: vi.fn(),
}));
vi.mock("@/lib/foods/prefs-client", () => ({
  currentPrefStatus: mocks.currentPrefStatus, setFoodMembership: mocks.setFoodMembership,
  reserveFoodMembershipIntent: mocks.reserveFoodMembershipIntent,
  raiseFoodMembershipIntent: (intent: unknown) => intent, readServerMembershipRev: async () => null,
  isLatestFoodMembershipIntent: mocks.isLatestFoodMembershipIntent,
  saveFoodNoteForRef: vi.fn(async () => undefined), readFoodMembership: () => mocks.membership(),
}));
vi.mock("@/lib/store", async (orig) => ({
  ...(await orig<typeof import("@/lib/store")>()), getFoods: mocks.getFoods, setFoodStatus: mocks.setFoodStatus,
}));
const { applyAvoidMark, undoAvoidMark, undoFoodListMark } = await import("@/lib/coach/apply-prefs");
const REF = (n: string) => `7a2c1b3d-0000-4000-8000-0000000000${n}`;
const ID = "action-1";
const row = (n: string, name: string, prefStatus: "avoid" | null = null): FoodHit => ({
  foodRefId: REF(n), name, brand: null, kcalPer100g: 30, proteinPer100g: 0.6, carbsPer100g: 7.6,
  fatPer100g: 0.2, prefStatus, catalogFoodRevisionId: Number(n.slice(1)), allergenTags: [], category: null,
});

describe("same-name matching, widening, apply & undo", () => {
  type CatRow = { catalog_food_id: number; description: string };
  const matches = (desc: string, pat: string) => {
    const p = pat.toLowerCase().replace(/\\(.)/g, "$1");
    return p.endsWith("%") ? desc.toLowerCase().startsWith(p.slice(0, -1)) : desc.toLowerCase() === p;
  };
  const widen = (rows: CatRow[], name: string, mintError = false) => {
    const patterns: string[] = [];
    const client = { from: () => {
      const q = { select: () => q, eq: () => q, order: () => q, ilike: (_c: string, p: string) => { patterns.push(p); return q; },
        limit: (n: number) => Promise.resolve({ data: rows.filter((r) => matches(r.description, patterns.at(-1) ?? "")).slice(0, n),
          error: null }) };
      return q;
    } };
    const admin = { rpc: async (_n: string, a: { p_catalog_food_id: number }) =>
      mintError ? { data: null, error: { message: "refused" } } : { data: REF(`z${a.p_catalog_food_id}`), error: null } };
    return sameNameRefIds(client as never, admin as never, "u1", name).then((refs) => ({ refs, patterns }));
  };
  const wm = ["Watermelon, raw", "Watermelon, seedless, raw", "Watermelon, frozen", "Watermelon juice",
    "Melon, watermelon pieces"].map((description, i) => ({ catalog_food_id: i + 1, description }));
  let h: AccountHandle;

  beforeEach(async () => {
    stubLocalStorage(); vi.clearAllMocks(); h = await resetTestAccount(); saveStore(defaultStore());
    mocks.currentPrefStatus.mockResolvedValue(null); mocks.setFoodMembership.mockResolvedValue(undefined);
    mocks.membership.mockReturnValue(undefined); mocks.getFoods.mockReturnValue({});
  });

  it("matches base names, filters revisions, widens small families, escapes LIKE, and grounds marks", async () => {
    expect([baseFoodName("Watermelon, raw"), baseFoodName("  Watermelon, seedless, raw "), baseFoodName("Watermelon juice")])
      .toEqual(["watermelon", "watermelon", "watermelon juice"]);
    expect([sameBaseName("Watermelon, raw", "Watermelon, seedless, raw"),
      sameBaseName("Watermelon, raw", "Watermelon juice"), sameBaseName("Watermelon, raw", "Melon, cantaloupe, raw")])
      .toEqual([true, false, false]);
    expect(sameBaseNameFoodIds(wm, "Watermelon, raw")).toEqual([1, 2, 3]);
    expect((await widen([wm[0], wm[1], { catalog_food_id: 3, description: "Watermelon" }, wm[3]], "Watermelon, raw")).refs)
      .toEqual([REF("z1"), REF("z2"), REF("z3")]);
    expect((await widen(Array.from({ length: SAME_NAME_CAP + 1 }, (_, i) => ({ catalog_food_id: i + 1, description: `Oil, kind ${i}` })),
      "Oil, olive, salad or cooking")).refs).toEqual([]);
    expect((await widen([wm[0], wm[1]], "Watermelon, raw", true)).refs).toEqual([]);
    expect((await widen([], "50% cocoa_bar, plain")).patterns).toEqual(["50\\% cocoa\\_bar", "50\\% cocoa\\_bar,%"]);

    const hits = [row("a1", "Watermelon, raw"), row("a2", "Watermelon, seedless, raw"), row("a3", "Watermelon, frozen")];
    const gr = (input: Parameters<typeof groundActions>[1][number], found = [hits[0]], same?: () => Promise<string[]>,
      sf = vi.fn(async () => found)) =>
      groundActions("u1", [input], TEST_PROFILE, { searchFoods: sf, newActionId: () => ID, ...(same ? { sameNameRefIds: same } : {}) })
        .then((res) => ({ res, sf }));
    const slotIn = { kind: "set_slot_item" as const, date: "2026-09-18", slot: "meal-2" as const, name: "watermelon", grams: 150 };
    expect((await gr({ kind: "add_to_avoid", name: "watermelon" }, undefined, async () => hits.map((x) => x.foodRefId!)))
      .res.actions[0]).toMatchObject({ kind: "add_to_avoid", foodRefId: REF("a1"), alsoFoodRefIds: [REF("a2"), REF("a3")] });
    const s = await gr(slotIn, undefined, async () => []);
    expect(s.res.actions[0]).not.toHaveProperty("alsoFoodRefIds"); expect(s.sf).toHaveBeenCalledTimes(1);
    expect(((await gr({ kind: "add_to_avoid", name: "watermelon" })).res.actions[0] as { alsoFoodRefIds: string[] }).alsoFoodRefIds)
      .toEqual([]);
    expect((await gr(slotIn, [row("a2", "Watermelon, seedless, raw", "avoid")])).res.actions[0].flagged).toEqual(["watermelon"]);
  });

  it("writes/undoes normalized marks and guards undoFoodListMark against newer marks", async () => {
    const avoidAction = { kind: "add_to_avoid" as const, actionId: ID, flagged: [], name: "Watermelon, raw",
      foodRefId: REF("a1"), alsoFoodRefIds: [REF("a2"), REF("a3")], catalogFoodRevisionId: 1,
      kcalPer100g: 30, proteinPer100g: 0.6, carbsPer100g: 7.6, fatPer100g: 0.2, verdict: "allowed" as const };
    const avoidOats = { kind: "add_to_avoid" as const, foodRefId: "ref-oats", localId: null, name: "Oats",
      previous: null, refs: [{ refId: "ref-oats", previous: null }] };
    const res = await applyAvoidMark(avoidAction);
    expect(mocks.setFoodMembership).toHaveBeenCalledWith("Watermelon, raw", "avoid", expect.objectContaining({ note: null, account: h }));
    expect(res.status === "applied" && res.token).toMatchObject({ foodRefId: REF("a1"), refs: [{ refId: REF("a1") }] });
    if (res.status !== "applied") throw new Error("expected applied");
    mocks.setFoodMembership.mockClear(); await undoAvoidMark(res.token as Parameters<typeof undoAvoidMark>[0]);
    expect(mocks.setFoodMembership).toHaveBeenCalledWith("Watermelon, raw", null, { note: null, account: h });
    mocks.currentPrefStatus.mockResolvedValue({ status: "eats", note: "post-run" });
    const prev = await applyAvoidMark(avoidAction); if (prev.status !== "applied") throw new Error("expected applied");
    expect(prev.token).toMatchObject({ previous: { status: "eats", note: "post-run" } });
    mocks.setFoodMembership.mockClear(); await undoAvoidMark(prev.token as Parameters<typeof undoAvoidMark>[0]);
    expect(mocks.setFoodMembership).toHaveBeenCalledWith("Watermelon, raw", "eats", { note: null, account: h });
    mocks.setFoodMembership.mockClear();
    await undoAvoidMark({ kind: "add_to_avoid", foodRefId: REF("a1"), localId: null,
      name: "Watermelon, raw", previous: null } as Parameters<typeof undoAvoidMark>[0]);
    expect(mocks.setFoodMembership).toHaveBeenCalledWith("Watermelon, raw", null, { note: null, account: h });

    mocks.setFoodMembership.mockClear();
    for (const [mem, tok] of [
      [{ status: "eats", note: null, rev: 9 }, avoidOats],
      [{ status: "avoid", note: null, rev: 9 }, { ...avoidOats, kind: "remove_from_avoid", previous: { status: "avoid", note: null } }],
      [{ status: "avoid", note: null, rev: 30 }, { ...avoidOats, markRev: 10 }],
    ] as const) {
      mocks.membership.mockReturnValue(mem); await expect(undoFoodListMark(tok)).rejects.toThrow(/changed since/i);
    }
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
    for (const mem of [{ status: "avoid", note: null, rev: 9 }, { status: "avoid", note: null, rev: 10 },
      { status: "avoid", note: null, rev: 31, sentRev: 10 }, undefined]) {
      mocks.setFoodMembership.mockClear(); mocks.membership.mockReturnValue(mem);
      await undoFoodListMark(mem && "rev" in mem && mem.rev >= 10 ? { ...avoidOats, markRev: 10 } : avoidOats);
      expect(mocks.setFoodMembership).toHaveBeenCalledWith("Oats", null, expect.anything());
    }
  });
});
