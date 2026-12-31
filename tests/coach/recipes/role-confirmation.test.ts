import { beforeEach, describe, expect, it, vi } from "vitest";

const sync = vi.hoisted(() => ({
  getRow: vi.fn(async (): Promise<Record<string, unknown> | undefined> => ({
    food_ref_id: "3f1b1a2c-0000-4000-8000-0000000000f1", status: "eats", role: null, no_cook: true, note: "works well", rev: 4,
  })),
  enqueueWithRow: vi.fn(async () => ({})),
  currentPrefStatus: vi.fn(async () => null),
  setFoodMembership: vi.fn(async () => null),
  reserveFoodMembershipIntent: vi.fn(() => ({})),
  isLatestFoodMembershipIntent: vi.fn(() => true),
}));
vi.mock("@/lib/sync/idb", () => ({ getRow: sync.getRow, closeAllAccountDbs: async () => undefined }));
vi.mock("@/lib/sync/outbox", () => ({ enqueueWithRow: sync.enqueueWithRow }));
vi.mock("@/lib/foods/prefs-client", () => ({
  currentPrefStatus: sync.currentPrefStatus, setFoodMembership: sync.setFoodMembership,
  reserveFoodMembershipIntent: sync.reserveFoodMembershipIntent, raiseFoodMembershipIntent: (i: unknown) => i,
  readServerMembershipRev: async () => null, isLatestFoodMembershipIntent: sync.isLatestFoodMembershipIntent,
  readFoodMembership: () => null,
}));
vi.mock("@/lib/store", () => ({ getFoods: () => ({}), setFoodNote: vi.fn(), setFoodStatus: vi.fn() }));

import { groundedCoachActionSchema } from "@/lib/coach/actions";
import { applyFoodListMark } from "@/lib/coach/apply-prefs";
import type { MealComponentRoleAdvice } from "@/lib/coach/role-advice";
import { confirmMealComponentRole } from "@/lib/coach/role-confirm";
import { AccountChanged, bindAccount, type AccountHandle } from "@/lib/device/account";
import { resetTestAccount } from "@/tests/helpers/account";

const ADVICE: MealComponentRoleAdvice = {
  foodRefId: "3f1b1a2c-0000-4000-8000-0000000000f1", suggestedRole: "fat_source", proposedRole: "fat",
  currentRole: null, reason: "The food is chiefly the meal's fat source.", confidence: 0.93, requiresConfirmation: true,
};
const addToEats = (actionId: string, roleAdvice: MealComponentRoleAdvice) => {
  const parsed = groundedCoachActionSchema.parse({
    kind: "add_to_eats", actionId, flagged: [], name: "Tahini", foodRefId: ADVICE.foodRefId, catalogFoodRevisionId: 7,
    kcalPer100g: 595, proteinPer100g: 17, carbsPer100g: 21, fatPer100g: 54, verdict: "allowed", roleAdvice,
  });
  if (parsed.kind !== "add_to_eats") throw new Error("expected an Eats action");
  return parsed;
};
let h: AccountHandle;

beforeEach(async () => {
  vi.clearAllMocks(); h = await resetTestAccount();
  sync.getRow.mockResolvedValue({ food_ref_id: ADVICE.foodRefId, status: "eats", role: null, no_cook: true, note: "works well", rev: 4 });
  sync.currentPrefStatus.mockResolvedValue(null); sync.setFoodMembership.mockResolvedValue(null);
});

describe("meal-component role confirmation", () => {
  it.each([
    ["not confirmed", ADVICE, false, null, { status: "awaiting_confirmation" }, false],
    ["confirm-required advice", ADVICE, true, null, { status: "awaiting_confirmation" }, false],
    ["automatic after confirmation", { ...ADVICE, requiresConfirmation: false }, true, null, { status: "persisted", role: "fat" }, true],
    ["existing stored role", { ...ADVICE, requiresConfirmation: false }, true, "protein" as const,
      { status: "unchanged", role: "protein" }, false],
    ["non-storable advisory role", { ...ADVICE, suggestedRole: "mixed_dish" as const, requiresConfirmation: false },
      true, null, { status: "not_storable" }, false],
  ])("confirmMealComponentRole: %s", async (_l, advice, confirmed, currentRole, expected, writes) => {
    const persistRole = vi.fn(async () => {});
    expect(await confirmMealComponentRole(advice, { confirmed, currentRole: async () => currentRole, persistRole })).toEqual(expected);
    if (writes) expect(persistRole).toHaveBeenCalledWith(ADVICE.foodRefId, "fat");
    else expect(persistRole).not.toHaveBeenCalled();
  });
  it("uses the outbox on confirmation and keeps automatic Eats role writes while guarding account switches", async () => {
    expect(await confirmMealComponentRole({ ...ADVICE, requiresConfirmation: false }, { confirmed: true }))
      .toEqual({ status: "persisted", role: "fat" });
    expect(sync.enqueueWithRow).toHaveBeenCalledOnce();
    const [, row, op] = sync.enqueueWithRow.mock.calls[0] as unknown as [unknown, Record<string, unknown>, Record<string, unknown>];
    expect(row).toMatchObject({ status: "eats", role: "fat", no_cook: true, note: "works well", rev: 5 });
    expect(op).toMatchObject({ entity: "user_food_prefs", entity_id: ADVICE.foodRefId, kind: "update", base_rev: 4 });
    expect(op.payload).toEqual({ role: "fat" });
    sync.enqueueWithRow.mockClear();
    await applyFoodListMark(addToEats("automatic-role", { ...ADVICE, requiresConfirmation: false }));
    expect(sync.enqueueWithRow).toHaveBeenCalledOnce();
    expect((sync.enqueueWithRow.mock.calls[0] as unknown as [unknown, unknown, Record<string, unknown>])[2])
      .toMatchObject({ entity: "user_food_prefs", entity_id: ADVICE.foodRefId, kind: "update", base_rev: 4 });
    sync.enqueueWithRow.mockClear();
    sync.getRow.mockImplementationOnce(async () => {
      bindAccount("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
      return { food_ref_id: ADVICE.foodRefId, status: "eats", role: null, rev: 4 };
    });
    await expect(applyFoodListMark(addToEats("turn-switch", { ...ADVICE, requiresConfirmation: false })))
      .rejects.toBeInstanceOf(AccountChanged);
    expect(sync.enqueueWithRow).not.toHaveBeenCalled();
  });
  it.each([
    ["confirm-required", "turn-action", ADVICE, true],
    ["first-time mark with missing row", "first-mark", ADVICE, false],
  ])("does not save a role when Eats action is applied (%s)", async (_l, id, advice, hasRow) => {
    if (!hasRow) sync.getRow.mockResolvedValue(undefined);
    const proposed = addToEats(id, advice);
    expect(sync.enqueueWithRow).not.toHaveBeenCalled();
    const result = await applyFoodListMark(proposed);
    if (!hasRow) expect(result).toMatchObject({ status: "applied" });
    expect(sync.setFoodMembership).toHaveBeenCalledWith("Tahini", "eats", expect.objectContaining({ note: null, account: h }));
    expect(sync.enqueueWithRow).not.toHaveBeenCalled();
  });
});
