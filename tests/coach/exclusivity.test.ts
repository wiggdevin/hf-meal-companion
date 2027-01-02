import { beforeEach, describe, expect, it, vi } from "vitest";
import { rotationPool, type Food } from "@/lib/foods";
import { __resetStoreCache, getFoods, loadStore, saveStore, setFoodStatus, upsertFood } from "@/lib/store";
import { expectAppliedToken, stubLocalStorage } from "@/tests/coach/_w4c1_helpers";
import { resetTestAccount } from "@/tests/helpers/account";
import type { AccountHandle } from "@/lib/device/account";

const mocks = vi.hoisted(() => ({
  currentPrefStatus: vi.fn(), setFoodMembership: vi.fn(), saveFoodNoteForRef: vi.fn(),
  reserveFoodMembershipIntent: vi.fn(() => ({})), raiseFoodMembershipIntent: (intent: unknown) => intent,
  readServerMembershipRev: async () => null, isLatestFoodMembershipIntent: vi.fn(() => true),
  readFoodMembership: vi.fn(() => undefined),
}));
vi.mock("@/lib/foods/prefs-client", () => mocks);
import { applyFoodListMark, undoFoodListMark } from "@/lib/coach/apply-prefs";

const refs = ["11", "12", "13"].map((s) => `3f1b1a2c-0000-4000-8000-0000000000${s}`);
const mark = (kind: "add_to_avoid" | "remove_from_avoid" | "add_to_eats" | "remove_from_eats") => ({
  kind, actionId: kind, flagged: [], name: "watermelon", foodRefId: refs[0], alsoFoodRefIds: refs.slice(1),
  catalogFoodRevisionId: 7, kcalPer100g: 30, proteinPer100g: 0.6, carbsPer100g: 7.6, fatPer100g: 0.2, verdict: "allowed",
}) as Parameters<typeof applyFoodListMark>[0];
let h: AccountHandle;
function seed(id = "local-watermelon"): Food {
  stubLocalStorage(); __resetStoreCache(); saveStore(loadStore(), { silent: true });
  const food: Food = { id, name: "watermelon", role: "carb", unit: "cup",
    perUnit: { protein: 1, carbs: 11, fat: 0 }, status: "eats", updatedAt: "2026-09-19T12:00:00.000Z" };
  upsertFood(food);
  return food;
}
beforeEach(async () => {
  vi.clearAllMocks(); h = await resetTestAccount();
  mocks.currentPrefStatus.mockResolvedValue(null);
  mocks.setFoodMembership.mockResolvedValue(undefined);
  mocks.saveFoodNoteForRef.mockResolvedValue(undefined);
});

describe("Eats/Avoid exclusivity", () => {
  it.each([["add_to_eats", "eats"], ["remove_from_avoid", null], ["add_to_avoid", "avoid"], ["remove_from_eats", null]] as const)(
    "maps %s to one normalized-name RPC with %s", async (kind, status) => {
      vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 8, 19, 12));
      try {
        if (kind.startsWith("remove_")) {
          mocks.currentPrefStatus.mockResolvedValue({ status: kind === "remove_from_avoid" ? "avoid" : "eats", note: null });
        }
        await applyFoodListMark(mark(kind));
        expect(mocks.setFoodMembership).toHaveBeenCalledTimes(1);
        expect(mocks.setFoodMembership).toHaveBeenCalledWith("watermelon", status, expect.objectContaining({ note: null }));
      } finally { vi.useRealTimers(); }
    });

  it("handles local removal, note-first remove_from_eats + Undo, and other-list refusals", async () => {
    const local = seed(); setFoodStatus(local.id, "avoid");
    await applyFoodListMark({ ...mark("remove_from_avoid"), name: local.name });
    expect(getFoods()[local.id].status).toBe("neutral");

    vi.clearAllMocks(); vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 8, 19, 12));
    try {
      mocks.currentPrefStatus.mockResolvedValue({ status: "eats", note: null, role: "protein", noCook: false });
      const food = seed(); const note = "removed from Favored by JADOS on 2026-09-19";
      const tok = expectAppliedToken(await applyFoodListMark({ ...mark("remove_from_eats"), name: food.name }), "remove_from_eats");
      expect(mocks.saveFoodNoteForRef).toHaveBeenCalledWith(refs[0], note, h, undefined, null);
      expect(mocks.saveFoodNoteForRef.mock.invocationCallOrder[0])
        .toBeLessThan(mocks.setFoodMembership.mock.invocationCallOrder[0]);
      expect(getFoods()[food.id].status).toBe("neutral");
      mocks.setFoodMembership.mockClear();
      await undoFoodListMark(tok);
      expect(mocks.setFoodMembership).toHaveBeenCalledWith(food.name, "eats", { note: null, account: h, acknowledge: true });
      expect(mocks.saveFoodNoteForRef).toHaveBeenCalledWith(refs[0], null, h, undefined, note);
      expect(getFoods()[food.id]).toMatchObject({ status: "eats" });
    } finally { vi.useRealTimers(); }

    for (const [kind, status, re] of [
      ["remove_from_eats", "avoid", /on your Avoid list, not Favored/],
      ["remove_from_avoid", "eats", /on your Favored list, not Avoid/],
    ] as const) {
      vi.clearAllMocks(); mocks.currentPrefStatus.mockResolvedValue({ status, note: null });
      expect(await applyFoodListMark(mark(kind))).toMatchObject({ status: "failed", reason: expect.stringMatching(re) });
      expect(mocks.setFoodMembership).not.toHaveBeenCalled(); expect(mocks.saveFoodNoteForRef).not.toHaveBeenCalled();
    }
  });

  it("enforces precedence, missing/failing removals, name normalization, single status, and note-free Undo", async () => {
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: null });
    mocks.readFoodMembership.mockReturnValueOnce({ status: "eats", note: null, rev: 4 } as never);
    expect((await applyFoodListMark(mark("remove_from_avoid"))).status).toBe("applied");
    expect(mocks.setFoodMembership).toHaveBeenCalledWith("watermelon", null, expect.anything());
    mocks.setFoodMembership.mockClear(); mocks.currentPrefStatus.mockResolvedValue(null);
    mocks.readFoodMembership.mockReturnValueOnce({ status: "avoid", note: null, rev: 4 } as never);
    expect((await applyFoodListMark({ ...mark("remove_from_eats"), name: "kiwi" })).status).toBe("failed");
    expect(await applyFoodListMark({ ...mark("remove_from_avoid"), name: "kiwi" }))
      .toMatchObject({ status: "failed", reason: "kiwi is not on your Avoid list, so nothing changed." });
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
    mocks.setFoodMembership.mockRejectedValueOnce(new Error("storage failed"));
    await expect(applyFoodListMark(mark("add_to_avoid"))).rejects.toThrow("storage failed");

    const local = seed("watermelon");
    await applyFoodListMark({ ...mark("add_to_avoid"), name: "Watermelon, raw" });
    expect(getFoods()[local.id].status).toBe("avoid");
    expect(rotationPool("rest", "meal-1", { kcal: 500, protein: 30, carbs: 50, fat: 20 }, getFoods())
      .flatMap((m) => m.components).some((c) => c.name === local.name)).toBe(false);
    setFoodStatus(local.id, "neutral");
    const foods = Object.values(getFoods());
    expect(foods.filter((f) => f.status === "eats" || f.status === "avoid").some((f) => f.id === local.id)).toBe(false);
    setFoodStatus(local.id, "avoid", "removed from Favored by JADOS on 2026-09-19");
    await undoFoodListMark({ kind: "remove_from_eats", foodRefId: refs[0], refs: [], localId: local.id,
      previous: null, localPrevious: { status: "eats", note: null } });
    expect(getFoods()[local.id]).toMatchObject({ status: "eats" });
    expect(getFoods()[local.id].note).toBeUndefined();
  });
});
