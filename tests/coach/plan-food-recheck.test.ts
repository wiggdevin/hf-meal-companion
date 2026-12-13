/**
 * JG-002: a plan or recipe write trusted the verdict made during the Dash turn. The dispatcher now
 * checks the foods again: this phone's Avoid marks first (no network), then the rules token the
 * turn was asked under against the server's current one. Real dispatcher and appliers; only
 * persistence and the two reads are mocked.
 */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyCoachAction, resetApplyState } from "@/lib/coach/apply-client";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";

const mocks = vi.hoisted(() => ({
  getRow: vi.fn(), getFoods: vi.fn(), readFoodMembership: vi.fn(), readRulesState: vi.fn(),
  saveMealEdit: vi.fn(), saveRecipe: vi.fn(), startRecording: vi.fn(),
}));
vi.mock("@/lib/sync/idb", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/sync/idb")>(), getRow: mocks.getRow,
}));
vi.mock("@/lib/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/store")>(), getFoods: mocks.getFoods,
}));
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/foods/prefs-client")>(),
  readFoodMembership: mocks.readFoodMembership,
}));
vi.mock("@/lib/foods/world/rules-version-client", () => ({ readRulesState: mocks.readRulesState }));
vi.mock("@/lib/recipes/accepted-client", async () => (await import("./fixtures/rules-stamp")).noPlannedRecipe);
vi.mock("@/lib/foods/eligible-client", async (original) => ({ ...(await original<object>()),
  ...(await import("./fixtures/rules-stamp")).allVerified }));
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
/** No recipe of this card's on the server yet. */
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({
  maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
vi.mock("@/lib/recipes-client", () => ({ saveRecipe: mocks.saveRecipe }));
vi.mock("@/lib/coach/undo-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/undo-client")>(), startRecording: mocks.startRecording,
}));
vi.mock("@/lib/coach/apply-shared", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/coach/apply-shared")>(),
  slotContext: () => ({ baseMealId: "m", components: [], planned: [], previous: null }),
}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN = { rulesVersion: 4, evidenceVersion: 9 };
const ASKED_UNDER: RulesStamp = { ...TOKEN, ruleBoundaryAt: null };
/** The server's answer now. */
const rulesNow = (over: object = {}) => ({ token: TOKEN, world: "open", ruleBoundaryAt: null, ...over });
const food = (name: string, ref: string): GroundedActionItem => ({ name, grams: 150, foodRefId: ref,
  catalogFoodRevisionId: 7, kcalPer100g: 208, proteinPer100g: 20, carbsPer100g: 1, fatPer100g: 13, verdict: "allowed" });
const salmon = food("Salmon, cooked", "11111111-1111-4111-8111-111111111111");
const rice = food("Rice, white, cooked", "22222222-2222-4222-8222-222222222222");

const ACTIONS: [string, CoachAction][] = [
  ["set_slot_meal", { kind: "set_slot_meal", actionId: "a-meal", date: "2026-10-12", slot: "meal-1", items: [rice, salmon], flagged: [] }],
  ["add_slot_item", { kind: "add_slot_item", actionId: "a-item", date: "2026-10-12", slot: "meal-1", item: salmon, flagged: [] }],
  ["save_recipe", { kind: "save_recipe", actionId: "a-recipe", name: "Bowl", items: [rice, salmon], flagged: [] }],
];
const ctx = { owner: A, tz: "UTC", rules: ASKED_UNDER as RulesStamp | null };
const reason = async (action: CoachAction, over: Partial<typeof ctx> = {}) => {
  const result = await applyCoachAction(action, { ...ctx, ...over });
  return result.status === "failed" ? result.reason : "applied";
};
const expectNothingWritten = () => {
  expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  expect(mocks.saveRecipe).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  resetApplyState();
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); }, removeItem: (k: string) => { storage.delete(k); } });
  unbindAccount(); bindAccount(A);
  mocks.getFoods.mockReturnValue({});
  mocks.readRulesState.mockResolvedValue(rulesNow());
  mocks.saveRecipe.mockResolvedValue({ recipeId: "r", rev: 1 });
});

describe.each(ACTIONS)("%s checks its foods again when it applies", (_kind, action) => {
  it("writes when nothing changed since the question", async () => {
    expect(await reason(action)).toBe("applied");
    expect(mocks.saveMealEdit.mock.calls.length + mocks.saveRecipe.mock.calls.length).toBe(1);
  });

  it("refuses a food whose synced mark is Avoid now, with no network", async () => {
    mocks.getRow.mockImplementation(async (_h: unknown, _e: string, ref: string) =>
      ref === salmon.foodRefId ? { status: "avoid" } : undefined);
    expect(await reason(action)).toBe("Salmon, cooked is on your Avoid list, so nothing was saved.");
    expect(mocks.readRulesState).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("refuses a name family on Avoid: \"Salmon, raw\" holds \"Salmon, cooked\"", async () => {
    mocks.getFoods.mockReturnValue({ x: { id: "x", name: "Salmon, raw", status: "avoid" } });
    expect(await reason(action)).toContain("on your Avoid list");
    expectNothingWritten();
  });

  it("refuses when this phone's marks cannot be read: an unread mark is not a clear one", async () => {
    mocks.getRow.mockRejectedValue(new Error("idb closed"));
    expect(await reason(action)).toMatch(/couldn’t check/);
    expectNothingWritten();
  });

  it("refuses when the rules or the food data moved since the question", async () => {
    mocks.readRulesState.mockResolvedValue(rulesNow({ token: { ...TOKEN, rulesVersion: 5 } }));
    expect(await reason(action)).toMatch(/changed since/);
    expectNothingWritten();
  });

  it("refuses when the current rules cannot be read (offline, or a failed read); a later Retry may pass", async () => {
    mocks.readRulesState.mockResolvedValueOnce(null);
    expect(await reason(action)).toMatch(/can’t check your food rules/);
    expectNothingWritten();
    expect(await reason(action)).toBe("applied");
  });

  it("refuses a chat action with no stamp: an old saved one, or a turn whose rules read failed", async () => {
    expect(await reason(action, { rules: null })).toMatch(/Ask for it again/);
    expect(mocks.readRulesState).not.toHaveBeenCalled();
    expectNothingWritten();
  });

  it("refuses a food put on Avoid while the rules were being read", async () => {
    mocks.readRulesState.mockImplementation(async () => {
      mocks.readFoodMembership.mockImplementation((_u: string, name: string) =>
        name === salmon.name ? { status: "avoid", rev: 1, note: null } : undefined);
      return rulesNow();
    });
    expect(await reason(action)).toContain("on your Avoid list");
    expectNothingWritten();
  });

  it("writes nothing for either account when it switches during the rules read", async () => {
    mocks.readRulesState.mockImplementation(async () => {
      unbindAccount(); bindAccount(B);
      return rulesNow();
    });
    expect(await reason(action)).not.toBe("applied");
    expectNothingWritten();
  });
});

it.each([["missing", undefined], ["damaged", { rulesVersion: 4, evidenceVersion: 9 }], ["null", null]])(
  "Plan and the recipe hub show server answers too: a %s stamp refuses", async (_name, rules) => {
    const result = await applyCoachAction({ ...ACTIONS[0][1], actionId: "hub-1" } as CoachAction,
      { owner: A, tz: "UTC", rules } as unknown as Parameters<typeof applyCoachAction>[1]);
    expect(result).toMatchObject({ status: "failed", reason: expect.stringMatching(/Ask for it again/) });
    expectNothingWritten();
  });

describe("a dated rule", () => {
  const action = ACTIONS[0][1];
  const at = (ms: number) => new Date(Date.now() + ms).toISOString();

  it("refuses once its date has passed, with no read: no counter moves on a date", async () => {
    expect(await reason(action, { rules: { ...ASKED_UNDER, ruleBoundaryAt: at(-1) } })).toMatch(/changed since/);
    expectNothingWritten();
  });

  it("writes while the stamped date still lies ahead and is still the next one", async () => {
    const boundary = at(60_000);
    mocks.readRulesState.mockResolvedValue(rulesNow({ ruleBoundaryAt: Date.parse(boundary) }));
    expect(await reason(action, { rules: { ...ASKED_UNDER, ruleBoundaryAt: boundary } })).toBe("applied");
  });

  it("refuses when the server's next date is another one: this phone's clock may be slow", async () => {
    const boundary = at(60_000);
    mocks.readRulesState.mockResolvedValue(rulesNow({ ruleBoundaryAt: null }));
    expect(await reason(action, { rules: { ...ASKED_UNDER, ruleBoundaryAt: boundary } })).toMatch(/changed since/);
    expectNothingWritten();
  });

  it("a date that cannot be read is not \"no date\"", async () => {
    mocks.readRulesState.mockResolvedValue(rulesNow({ ruleBoundaryAt: undefined }));
    expect(await reason(action)).toMatch(/can’t check your food rules/);
    expectNothingWritten();
  });
});

it("other kinds are not held: a move needs no food check", async () => {
  const move: CoachAction = { kind: "move_slot", actionId: "mv", date: "2026-10-12", slot: "meal-1", time: "13:00", flagged: [] };
  expect(await reason(move, { rules: null })).toBe("applied");
  expect(mocks.getRow).not.toHaveBeenCalled();
});
