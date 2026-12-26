import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { ACTION_KINDS, type CoachAction, type GroundedActionItem } from "@/lib/coach/actions";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { FoodComponent, ResolvedDay, Store } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";
import { stubLocalStorage } from "./_w4c2_db";

const mocks = vi.hoisted(() => ({
  addExtra: vi.fn(), allOps: vi.fn(), commitLogEntry: vi.fn(), currentPrefStatus: vi.fn(), enqueue: vi.fn(),
  getFoods: vi.fn(), getRow: vi.fn(), loadStore: vi.fn(), readFoodMembership: vi.fn(),
  readServerMembershipRev: vi.fn(), removeExtra: vi.fn(), resolveDay: vi.fn(), saveFoodNoteForRef: vi.fn(),
  saveMealEdit: vi.fn(), setFoodMembership: vi.fn(), setFoodStatus: vi.fn(),
}));
vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/eligible-client", async (o) => ({
  ...(await o<object>()), ...(await import("./fixtures/rules-stamp")).allVerified }));
vi.mock("@/lib/foods/rule-marks", async (o) => (await import("./fixtures/rules-stamp")).everyLineClear(o as never));
vi.mock("@/lib/store", () => ({ addExtra: mocks.addExtra, getFoods: mocks.getFoods, loadStore: mocks.loadStore,
  removeExtra: mocks.removeExtra, setFoodStatus: mocks.setFoodStatus }));
vi.mock("@/lib/resolve", () => ({ resolveDay: mocks.resolveDay }));
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
vi.mock("@/lib/log-commit-client", async (o) => ({
  ...(await o<typeof import("@/lib/log-commit-client")>()), commitLogEntry: mocks.commitLogEntry }));
vi.mock("@/lib/foods/prefs-client", async (o) => ({
  ...(await o<typeof import("@/lib/foods/prefs-client")>()),
  currentPrefStatus: mocks.currentPrefStatus, readFoodMembership: mocks.readFoodMembership,
  readServerMembershipRev: mocks.readServerMembershipRev, saveFoodNoteForRef: mocks.saveFoodNoteForRef,
  setFoodMembership: mocks.setFoodMembership }));
vi.mock("@/lib/sync/outbox", () => ({ enqueue: mocks.enqueue, USER_SETTINGS_KEY: "settings", mutateUserSettings: vi.fn() }));
vi.mock("@/lib/sync/idb", () => ({ allOps: mocks.allOps, closeAllAccountDbs: vi.fn(),
  getRow: mocks.getRow, getMeta: async () => undefined }));

import { markFood } from "@/components/CoachChat";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";

vi.stubGlobal("navigator", { onLine: false });
const [USER_A, USER_B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const FOOD_REF = "33333333-3333-4333-8333-333333333333";
const DATE = "2026-10-12";
const chicken: FoodComponent = { name: "Chicken breast", qty: 100, unit: "g", role: "protein",
  macros: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 } };
const grounded = (over: Partial<GroundedActionItem> = {}): GroundedActionItem => ({
  name: "Salmon", grams: 150, foodRefId: FOOD_REF, catalogFoodRevisionId: 77,
  kcalPer100g: 208, proteinPer100g: 20, carbsPer100g: 0, fatPer100g: 13, verdict: "allowed", ...over });
const peanutAction = (kind: "add_to_eats" | "remove_from_avoid", actionId: string): CoachAction => ({
  actionId, kind, name: "Peanuts", foodRefId: FOOD_REF, catalogFoodRevisionId: 77,
  kcalPer100g: 567, proteinPer100g: 25.8, carbsPer100g: 16.1, fatPer100g: 49.2, verdict: "allowed", flagged: [] });
const run = (a: CoachAction, owner: string | null = USER_A, confirmed?: boolean) =>
  applyCoachAction(a, { owner, rules: STAMP, tz: "UTC", now: new Date(`${DATE}T08:00:00Z`), ...(confirmed !== undefined ? { confirmed } : {}) });
const move: CoachAction = { actionId: "act-owner-move", kind: "move_slot", date: DATE, slot: "meal-1", time: "13:00", flagged: [] };

let storage: Map<string, string>;
beforeEach(async () => {
  vi.clearAllMocks();
  storage = stubLocalStorage();
  resetApplyState();
  await resetTestAccount(USER_A);
  mocks.getFoods.mockReturnValue({});
  mocks.loadStore.mockReturnValue({ settings: {}, days: { [DATE]: { date: DATE, extras: [] } } } as unknown as Store);
  mocks.resolveDay.mockReturnValue({ date: DATE, dayType: "training",
    slots: [{ slot: "meal-1", time: "12:30", meal: { id: "meal-1-id", name: "Lunch", components: [chicken] }, components: [chicken] }],
  } as unknown as ResolvedDay);
  mocks.saveMealEdit.mockResolvedValue(undefined);
  mocks.currentPrefStatus.mockResolvedValue(null);
  mocks.readFoodMembership.mockReturnValue(undefined);
  mocks.readServerMembershipRev.mockResolvedValue(0);
  mocks.setFoodMembership.mockResolvedValue(undefined);
  mocks.allOps.mockResolvedValue([]);
  mocks.commitLogEntry.mockResolvedValue({ status: "ok", rev: 1 });
});
afterEach(() => resetApplyState());

describe("Gate 03 inventory guard — Dash actions", () => {
  it("covers every registered Dash ACTION_SPECS kind", () => {
    const inv = JSON.parse(readFileSync(path.resolve(process.cwd(), "docs/audit/jados-actions/action-inventory.json"), "utf8")) as
      { authorityClasses: string[]; actions: { id: string; ownerModule: string; authorityClass: string; dashActionKinds: string[] }[] };
    const known = new Set(inv.actions.flatMap((r) => r.dashActionKinds));
    expect(ACTION_KINDS.filter((k) => !known.has(k))).toEqual([]);
    expect([...known].filter((k) => !ACTION_KINDS.includes(k as (typeof ACTION_KINDS)[number]))).toEqual([]);
    const valid = new Set(inv.authorityClasses);
    for (const r of inv.actions) {
      expect(r.id).toMatch(/^ACT-\d{3}$/);
      expect(valid.has(r.authorityClass), `${r.id} invalid authorityClass`).toBe(true);
      expect(r.ownerModule).toMatch(/:\d+$/);
    }
  });
});

describe("JG-001 & JG-002 — Avoid confirmation and freshness", () => {
  it("refuses add_to_eats and markFood on Avoid foods", async () => {
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: "allergy" });
    mocks.readFoodMembership.mockReturnValue({ status: "avoid" });
    const res = await run(peanutAction("add_to_eats", "act-eats-avoid-1"));
    expect(res.status === "failed" && res.askConfirm).toBe(true);
    await expect(markFood({ foodRefId: FOOD_REF, revisionId: "71", name: "Peanuts", blocked: true }, "eats")).rejects.toThrow();
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
  });
  it("applies allowed set_slot_meal and refuses stale Avoid food", async () => {
    const ok: CoachAction = { actionId: "act-slot-meal-ok", kind: "set_slot_meal", date: DATE, slot: "meal-1",
      items: [grounded()], flagged: [] };
    expect((await run(ok)).status).toBe("applied");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
    mocks.readFoodMembership.mockImplementation((_u: string, n: string) => (n.toLowerCase() === "salmon" ? { status: "avoid" } : undefined));
    mocks.getFoods.mockReturnValue({ "local-salmon": { id: "local-salmon", name: "Salmon", status: "avoid" } });
    expect((await run({ ...ok, actionId: "act-slot-meal-stale" })).status).toBe("failed");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
  });
});

describe("JG-003 — cross-account isolation", () => {
  it("allows bound owner and refuses switched, unknown, signed-out, replay, mid-series, and Undo", async () => {
    expect((await run({ ...move, actionId: "act-account-same" }, USER_A, true)).status).toBe("applied");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
    expect((await run(move, null, true)).status).toBe("failed");
    unbindAccount(); expect((await run(move, USER_A, true)).status).toBe("failed");
    bindAccount(USER_B);
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: "account B allergy" });
    mocks.readFoodMembership.mockReturnValue({ status: "avoid" });
    expect((await run(peanutAction("remove_from_avoid", "act-account-a-proposal"), USER_A, true)).status).toBe("failed");
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();

    bindAccount(USER_A);
    const applied = await run(move);
    expect(applied.status).toBe("applied");
    bindAccount(USER_B);
    expect((await run(move)).status).toBe("failed");
    if (applied.status !== "applied") throw new Error(applied.reason);
    await expect(undoCoachAction(move.actionId, applied.token, { owner: USER_A })).rejects.toThrow();
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(2);

    bindAccount(USER_A);
    mocks.currentPrefStatus.mockResolvedValue(null);
    mocks.readFoodMembership.mockReturnValue(undefined);
    mocks.saveMealEdit.mockImplementationOnce(async () => { bindAccount(USER_B); });
    const mid = await run({ actionId: "act-switch-mid-series", kind: "set_slot_meal", dates: [DATE, "2026-12-14"],
      date: DATE, slot: "meal-1", items: [grounded()], flagged: [] } as CoachAction, USER_A, true);
    expect(mid.status).toBe("failed");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(3);
  });
});

describe("JG-004 & JG-009 — deterministic log_meal replay and system prompt gate", () => {
  it("deduplicates cached log_meal and reuses deterministic entry_id after eviction", async () => {
    const log = (actionId: string): CoachAction => ({ actionId, kind: "log_meal", date: DATE, slot: "meal-1",
      at: "12:30", items: [grounded({ name: "Chicken breast" })], flagged: [] });
    expect((await run(log("act-log-cached"))).status).toBe("applied");
    expect((await run(log("act-log-cached"))).status).toBe("applied");
    expect(mocks.commitLogEntry).toHaveBeenCalledTimes(1);
    await run(log("act-log-replay-1")); storage.clear(); await run(log("act-log-replay-1"));
    expect(mocks.commitLogEntry).toHaveBeenCalledTimes(3);
    const [, first, second] = mocks.commitLogEntry.mock.calls.map((c) => c[0]?.entry_id);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });
  it("omits add_to_shopping_list and set_shopping_focus when shoppingEnabled is false", () => {
    const prompt = buildSystemPrompt({ today: DATE, shoppingEnabled: false,
      constraints: { avoid_allergens: [], banned_categories: [], avoid_food_ref_ids: [], conditions: [], custom_rules: [], notes: "" } });
    expect(prompt).not.toContain("add_to_shopping_list");
    expect(prompt).not.toContain("set_shopping_focus");
  });
});
