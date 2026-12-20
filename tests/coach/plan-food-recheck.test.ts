// JG-002: plan and recipe writes re-check local Avoid marks and server rules stamp at apply time.
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { applyCoachAction, resetApplyState } from "@/lib/coach/apply-client";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RulesStamp } from "@/lib/foods/world/rules-stamp";
import { stubLocalStorage } from "./_w4c2_db";

const mocks = vi.hoisted(() => ({ getRow: vi.fn(), getFoods: vi.fn(), readFoodMembership: vi.fn(),
  readRulesState: vi.fn(), saveMealEdit: vi.fn(), saveRecipe: vi.fn(), startRecording: vi.fn() }));
vi.mock("@/lib/sync/idb", async (o) => ({ ...(await o<typeof import("@/lib/sync/idb")>()), getRow: mocks.getRow }));
vi.mock("@/lib/store", async (o) => ({ ...(await o<typeof import("@/lib/store")>()), getFoods: mocks.getFoods }));
vi.mock("@/lib/foods/prefs-client", async (o) => ({
  ...(await o<typeof import("@/lib/foods/prefs-client")>()), readFoodMembership: mocks.readFoodMembership }));
vi.mock("@/lib/foods/world/rules-version-client", () => ({ readRulesState: mocks.readRulesState }));
vi.mock("@/lib/recipes/accepted-client", async () => (await import("./fixtures/rules-stamp")).noPlannedRecipe);
vi.mock("@/lib/foods/eligible-client", async (o) => ({
  ...(await o<object>()), ...(await import("./fixtures/rules-stamp")).allVerified }));
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
vi.mock("@/lib/supabase/client", () => ({ browserClient: () => ({ from: () => ({ select: () => ({ eq: () => ({
  maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
vi.mock("@/lib/recipes-client", () => ({ saveRecipe: mocks.saveRecipe }));
vi.mock("@/lib/coach/undo-client", async (o) => ({
  ...(await o<typeof import("@/lib/coach/undo-client")>()), startRecording: mocks.startRecording }));
vi.mock("@/lib/coach/apply-shared", async (o) => ({
  ...(await o<typeof import("@/lib/coach/apply-shared")>()),
  slotContext: () => ({ baseMealId: "m", components: [], planned: [], previous: null }) }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TOKEN = { rulesVersion: 4, evidenceVersion: 9 };
const ASKED: RulesStamp = { ...TOKEN, ruleBoundaryAt: null };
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
const reason = async (action: CoachAction, rules: RulesStamp | null = ASKED) => {
  const res = await applyCoachAction(action, { owner: A, tz: "UTC", rules });
  return res.status === "failed" ? res.reason : "applied";
};
const nothingWritten = () => {
  expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  expect(mocks.saveRecipe).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.resetAllMocks();
  resetApplyState();
  stubLocalStorage();
  unbindAccount(); bindAccount(A);
  mocks.getFoods.mockReturnValue({});
  mocks.readRulesState.mockResolvedValue(rulesNow());
  mocks.saveRecipe.mockResolvedValue({ recipeId: "r", rev: 1 });
});

describe.each(ACTIONS)("%s re-checks foods at apply", (_kind, action) => {
  it("applies when unchanged", async () => {
    expect(await reason(action)).toBe("applied");
    expect(mocks.saveMealEdit.mock.calls.length + mocks.saveRecipe.mock.calls.length).toBe(1);
  });

  it.each<[string, () => void, RegExp, boolean]>([
    ["local Avoid", () => mocks.getRow.mockImplementation(async (_h: unknown, _e: string, r: string) =>
      r === salmon.foodRefId ? { status: "avoid" } : undefined), /^Salmon, cooked is on your Avoid list/, true],
    ["family Avoid", () => mocks.getFoods.mockReturnValue({ x: { id: "x", name: "Salmon, raw", status: "avoid" } }),
      /on your Avoid list/, true],
    ["unread marks", () => mocks.getRow.mockRejectedValue(new Error("idb closed")), /couldn’t check/, true],
    ["stale rules", () => mocks.readRulesState.mockResolvedValue(rulesNow({ token: { ...TOKEN, rulesVersion: 5 } })),
      /changed since/, false],
    ["offline rules", () => mocks.readRulesState.mockResolvedValueOnce(null), /can’t check your food rules/, false],
    ["race Avoid", () => mocks.readRulesState.mockImplementation(async () => {
      mocks.readFoodMembership.mockImplementation((_u: string, n: string) =>
        n === salmon.name ? { status: "avoid", rev: 1, note: null } : undefined);
      return rulesNow();
    }), /on your Avoid list/, false],
    ["account switch", () => mocks.readRulesState.mockImplementation(async () => {
      unbindAccount(); bindAccount(B); return rulesNow();
    }), /^(?!applied$)/, false],
  ])("refuses on %s", async (_name, setup, match, noNet) => {
    setup();
    expect(await reason(action)).toMatch(match);
    if (noNet) expect(mocks.readRulesState).not.toHaveBeenCalled();
    nothingWritten();
  });

  it("refuses null stamp without calling readRulesState", async () => {
    expect(await reason(action, null)).toMatch(/Ask for it again/);
    expect(mocks.readRulesState).not.toHaveBeenCalled();
    nothingWritten();
  });
});

it.each([["missing", undefined], ["damaged", { rulesVersion: 4, evidenceVersion: 9 }], ["null", null]])(
  "refuses %s stamp on hub actions", async (_name, rules) => {
    const res = await applyCoachAction({ ...ACTIONS[0][1], actionId: "hub-1" } as CoachAction,
      { owner: A, tz: "UTC", rules } as unknown as Parameters<typeof applyCoachAction>[1]);
    expect(res).toMatchObject({ status: "failed", reason: expect.stringMatching(/Ask for it again/) });
    nothingWritten();
  });

const at = (ms: number) => new Date(Date.now() + ms).toISOString();
const futureBoundary = at(60_000);
it.each<[string, RulesStamp, () => void, string | RegExp]>([
  ["past boundary", { ...ASKED, ruleBoundaryAt: at(-1) }, () => {}, /changed since/],
  ["future matching", { ...ASKED, ruleBoundaryAt: futureBoundary },
    () => mocks.readRulesState.mockResolvedValue(rulesNow({ ruleBoundaryAt: Date.parse(futureBoundary) })), "applied"],
  ["server cleared boundary", { ...ASKED, ruleBoundaryAt: futureBoundary },
    () => mocks.readRulesState.mockResolvedValue(rulesNow({ ruleBoundaryAt: null })), /changed since/],
  ["unreadable boundary", ASKED,
    () => mocks.readRulesState.mockResolvedValue(rulesNow({ ruleBoundaryAt: undefined })), /can’t check your food rules/],
])("dated rule: %s", async (_name, rules, setup, expected) => {
  setup();
  const out = await reason(ACTIONS[0][1], rules);
  if (typeof expected === "string") expect(out).toBe(expected);
  else { expect(out).toMatch(expected); nothingWritten(); }
});

it("skips food checks for move_slot", async () => {
  expect(await reason({ kind: "move_slot", actionId: "mv", date: "2026-10-12", slot: "meal-1", time: "13:00", flagged: [] }, null))
    .toBe("applied");
  expect(mocks.getRow).not.toHaveBeenCalled();
});
