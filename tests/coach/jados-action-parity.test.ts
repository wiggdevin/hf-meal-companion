import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STAMP } from "./fixtures/rules-stamp";
import { ACTION_KINDS, type CoachAction, type GroundedActionItem } from "@/lib/coach/actions";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { FoodComponent, ResolvedDay, Store } from "@/lib/types";
import { resetTestAccount } from "@/tests/helpers/account";

const mocks = vi.hoisted(() => ({
  addExtra: vi.fn(),
  allOps: vi.fn(),
  commitLogEntry: vi.fn(),
  currentPrefStatus: vi.fn(),
  enqueue: vi.fn(),
  getFoods: vi.fn(),
  getRow: vi.fn(),
  loadStore: vi.fn(),
  readFoodMembership: vi.fn(),
  readServerMembershipRev: vi.fn(),
  removeExtra: vi.fn(),
  resolveDay: vi.fn(),
  saveFoodNoteForRef: vi.fn(),
  saveMealEdit: vi.fn(),
  setFoodMembership: vi.fn(),
  setFoodStatus: vi.fn(),
}));

vi.mock("@/lib/foods/world/rules-version-client", async () => (await import("./fixtures/rules-stamp")).unmovedRules);
vi.mock("@/lib/foods/eligible-client", async (original) => ({ ...(await original<object>()),
  ...(await import("./fixtures/rules-stamp")).allVerified }));
vi.mock("@/lib/foods/rule-marks", async (original) =>
  (await import("./fixtures/rules-stamp")).everyLineClear(original as never));
vi.mock("@/lib/store", () => ({
  addExtra: mocks.addExtra,
  getFoods: mocks.getFoods,
  loadStore: mocks.loadStore,
  removeExtra: mocks.removeExtra,
  setFoodStatus: mocks.setFoodStatus,
}));
vi.mock("@/lib/resolve", () => ({ resolveDay: mocks.resolveDay }));
vi.mock("@/lib/plan-day-client", () => ({ saveMealEdit: mocks.saveMealEdit }));
vi.mock("@/lib/log-commit-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/log-commit-client")>();
  return { ...actual, commitLogEntry: mocks.commitLogEntry };
});
vi.mock("@/lib/foods/prefs-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/foods/prefs-client")>();
  return {
    ...actual,
    currentPrefStatus: mocks.currentPrefStatus,
    readFoodMembership: mocks.readFoodMembership,
    readServerMembershipRev: mocks.readServerMembershipRev,
    saveFoodNoteForRef: mocks.saveFoodNoteForRef,
    setFoodMembership: mocks.setFoodMembership,
  };
});
vi.mock("@/lib/sync/outbox", () => ({
  enqueue: mocks.enqueue,
  USER_SETTINGS_KEY: "settings",
  mutateUserSettings: vi.fn(),
}));
vi.mock("@/lib/sync/idb", () => ({
  allOps: mocks.allOps,
  closeAllAccountDbs: vi.fn(),
  getRow: mocks.getRow,
  getMeta: async () => undefined,
}));

import { markFood } from "@/components/CoachChat";
import { applyCoachAction, resetApplyState, undoCoachAction } from "@/lib/coach/apply-client";

vi.stubGlobal("navigator", { onLine: false });

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const FOOD_REF = "33333333-3333-4333-8333-333333333333";
const DATE = "2026-10-12";

type InventoryActionRow = {
  id: string;
  description: string;
  ownerModule: string;
  entryPoints: { ui: string; dash: string; mcp: string; native: string };
  dashActionKinds: string[];
  mcpTools: string[];
  accountScopeAndAuth: string;
  requiredInputs: string;
  preview: string;
  confirmation: string;
  idempotencyKey: string;
  revisionOrStalenessCheck: string;
  undo: string;
  policyOrAllergyCheckAtExecution: string;
  offlineBehaviour: string;
  existingTest: string;
  authorityClass: string;
};

type ActionInventory = {
  authorityClasses: string[];
  actions: InventoryActionRow[];
  readOnlyMcpTools: { name: string }[];
};

function loadInventory(): ActionInventory {
  const file = path.resolve(process.cwd(), "docs/audit/jados-actions/action-inventory.json");
  return JSON.parse(readFileSync(file, "utf8")) as ActionInventory;
}

const chicken: FoodComponent = {
  name: "Chicken breast",
  qty: 100,
  unit: "g",
  role: "protein",
  macros: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
};

function grounded(overrides: Partial<GroundedActionItem> = {}): GroundedActionItem {
  return {
    name: "Salmon",
    grams: 150,
    foodRefId: FOOD_REF,
    catalogFoodRevisionId: 77,
    kcalPer100g: 208,
    proteinPer100g: 20,
    carbsPer100g: 0,
    fatPer100g: 13,
    verdict: "allowed",
    ...overrides,
  };
}

function fakeDay(components: FoodComponent[] = [chicken], time = "12:30"): ResolvedDay {
  return {
    date: DATE,
    dayType: "training",
    slots: [
      {
        slot: "meal-1",
        time,
        meal: { id: "meal-1-id", name: "Lunch", components },
        components,
      },
    ],
  } as unknown as ResolvedDay;
}

let storage: Map<string, string>;

beforeEach(async () => {
  vi.clearAllMocks();
  storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => { storage.set(k, v); },
    removeItem: (k: string) => { storage.delete(k); },
    clear: () => { storage.clear(); },
  });
  resetApplyState();
  await resetTestAccount(USER_A);

  mocks.getFoods.mockReturnValue({});
  mocks.loadStore.mockReturnValue({ settings: {}, days: { [DATE]: { date: DATE, extras: [] } } } as unknown as Store);
  mocks.resolveDay.mockReturnValue(fakeDay());
  mocks.saveMealEdit.mockResolvedValue(undefined);
  mocks.currentPrefStatus.mockResolvedValue(null);
  mocks.readFoodMembership.mockReturnValue(undefined);
  mocks.readServerMembershipRev.mockResolvedValue(0);
  mocks.setFoodMembership.mockResolvedValue(undefined);
  mocks.allOps.mockResolvedValue([]);
  mocks.commitLogEntry.mockResolvedValue({ status: "ok", rev: 1 });
});

afterEach(() => {
  resetApplyState();
});

describe("Gate 03 inventory guard — Dash actions", () => {
  it("covers every registered Dash ACTION_SPECS kind in docs/audit/jados-actions/action-inventory.json", () => {
    const inventory = loadInventory();
    const inventoriedKinds = new Set(inventory.actions.flatMap((row) => row.dashActionKinds));
    const missingKinds = ACTION_KINDS.filter((kind) => !inventoriedKinds.has(kind));
    const unknownKinds = [...inventoriedKinds].filter(
      (kind) => !ACTION_KINDS.includes(kind as (typeof ACTION_KINDS)[number]),
    );

    expect(missingKinds, `Uninventoried Dash action kinds: ${missingKinds.join(", ")}`).toEqual([]);
    expect(unknownKinds, `Stale Dash action kinds in inventory: ${unknownKinds.join(", ")}`).toEqual([]);

    const validClasses = new Set(inventory.authorityClasses);
    for (const row of inventory.actions) {
      expect(row.id).toMatch(/^ACT-\d{3}$/);
      expect(validClasses.has(row.authorityClass), `${row.id} invalid authorityClass`).toBe(true);
      expect(row.ownerModule).toMatch(/:\d+$/);
    }
  });
});

describe("JG-001 (S1) — Dash FoodSearchBlock Favor bypasses policy and Avoid confirmation", () => {
  it("companion: Dash add_to_eats action refuses to lift an Avoid mark without explicit confirmation", async () => {
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: "allergy" });
    mocks.readFoodMembership.mockReturnValue({ status: "avoid" });

    const action: CoachAction = {
      actionId: "act-eats-avoid-1",
      kind: "add_to_eats",
      name: "Peanuts",
      foodRefId: FOOD_REF,
      catalogFoodRevisionId: 77,
      kcalPer100g: 567,
      proteinPer100g: 25.8,
      carbsPer100g: 16.1,
      fatPer100g: 49.2,
      verdict: "allowed",
      flagged: [],
    };

    const result = await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC" });
    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.askConfirm).toBe(true);
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
  });

  it("JG-001: FoodSearchBlock markFood refuses to Favor a blocked / Avoid-listed food without policy clearance or confirmation", async () => {
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: "peanut allergy" });
    mocks.readFoodMembership.mockReturnValue({ status: "avoid" });

    // Caller: components/coach/blocks/food_search.tsx:33 -> components/CoachChat.tsx:80
    // Expected: markFood must refuse favoring a food flagged blocked: true / status: "avoid"
    await expect(
      markFood(
        { foodRefId: FOOD_REF, revisionId: "71", name: "Peanuts", blocked: true },
        "eats",
      ),
    ).rejects.toThrow();
    expect(mocks.setFoodMembership).not.toHaveBeenCalledWith(
      "Peanuts",
      "eats",
      expect.anything(),
    );
  });
});

describe("JG-002 (S1) — Stale rule/Avoid freshness at execution for Dash set_slot_meal", () => {
  it("companion: set_slot_meal succeeds when the grounded food is allowed and not Avoid", async () => {
    const action: CoachAction = {
      actionId: "act-slot-meal-ok",
      kind: "set_slot_meal",
      date: DATE,
      slot: "meal-1",
      items: [grounded({ name: "Salmon", verdict: "allowed" })],
      flagged: [],
    };

    const result = await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC" });
    expect(result.status).toBe("applied");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
  });

  it("JG-002: set_slot_meal refuses to write a food marked Avoid after the Dash turn grounded it", async () => {
    // Food was grounded as verdict: "allowed" during the turn, then marked Avoid before apply.
    mocks.readFoodMembership.mockImplementation((_uid: string, name: string) =>
      name.toLowerCase() === "salmon" ? { status: "avoid" } : undefined,
    );
    mocks.getFoods.mockReturnValue({
      "local-salmon": { id: "local-salmon", name: "Salmon", status: "avoid" },
    });

    const staleAction: CoachAction = {
      actionId: "act-slot-meal-stale",
      kind: "set_slot_meal",
      date: DATE,
      slot: "meal-1",
      items: [grounded({ name: "Salmon", verdict: "allowed" })],
      flagged: [],
    };

    // Expected: execution rechecks current Avoid list and refuses instead of writing to plan_days.
    const result = await applyCoachAction(staleAction, { owner: USER_A, rules: STAMP, tz: "UTC" });
    expect(result.status).toBe("failed");
    expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  });
});

describe("JG-003 (S1) — Cross-account write when device account switches between preview and confirm", () => {
  it("companion: confirmed action applies normally while the originating account stays bound", async () => {
    const action: CoachAction = {
      actionId: "act-account-same",
      kind: "move_slot",
      date: DATE,
      slot: "meal-1",
      time: "13:00",
      flagged: [],
    };

    const result = await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC", confirmed: true });
    expect(result.status).toBe("applied");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
  });

  it("JG-003: applyCoachAction refuses Account A's confirmed proposal after the device switches to Account B", async () => {
    const accountAAction: CoachAction = {
      actionId: "act-account-a-proposal",
      kind: "remove_from_avoid",
      name: "Peanuts",
      foodRefId: FOOD_REF,
      catalogFoodRevisionId: 77,
      kcalPer100g: 567,
      proteinPer100g: 25.8,
      carbsPer100g: 16.1,
      fatPer100g: 49.2,
      verdict: "allowed",
      flagged: [],
    };

    // Between preview (under Account A) and confirm tap, the device switches to Account B.
    bindAccount(USER_B);
    mocks.currentPrefStatus.mockResolvedValue({ status: "avoid", note: "account B allergy" });
    mocks.readFoodMembership.mockReturnValue({ status: "avoid" });

    // Expected: action/context bound to originating Account A must not execute against Account B.
    const result = await applyCoachAction(accountAAction, { owner: USER_A, rules: STAMP, tz: "UTC", confirmed: true });
    expect(result.status).toBe("failed");
    expect(mocks.setFoodMembership).not.toHaveBeenCalled();
  });

  const move: CoachAction = {
    actionId: "act-owner-move", kind: "move_slot", date: DATE, slot: "meal-1", time: "13:00", flagged: [],
  };

  it("JG-003: an action with no known owner is refused and writes nothing", async () => {
    const result = await applyCoachAction(move, { owner: null, rules: STAMP, tz: "UTC", confirmed: true });
    expect(result.status).toBe("failed");
    expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  });

  it("JG-003: with no account signed in, Account A's action is refused and writes nothing", async () => {
    unbindAccount();
    const result = await applyCoachAction(move, { owner: USER_A, rules: STAMP, tz: "UTC", confirmed: true });
    expect(result.status).toBe("failed");
    expect(mocks.saveMealEdit).not.toHaveBeenCalled();
  });

  it("JG-003: an action already applied under Account A is not reported as applied to Account B", async () => {
    expect((await applyCoachAction(move, { owner: USER_A, rules: STAMP, tz: "UTC" })).status).toBe("applied");
    bindAccount(USER_B);
    expect((await applyCoachAction(move, { owner: USER_A, rules: STAMP, tz: "UTC" })).status).toBe("failed");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
  });

  it("JG-003: an account switch while an apply is in flight stops the writes still to come", async () => {
    mocks.saveMealEdit.mockImplementationOnce(async () => { bindAccount(USER_B); });
    const result = await applyCoachAction({
      actionId: "act-switch-mid-series", kind: "set_slot_meal", dates: [DATE, "2026-12-14"], date: DATE,
      slot: "meal-1", items: [grounded({ name: "Salmon" })], flagged: [],
    } as CoachAction, { owner: USER_A, rules: STAMP, tz: "UTC" });
    expect(result.status).toBe("failed");
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
  });

  it("JG-003: Undo of Account A's action is refused under Account B", async () => {
    const applied = await applyCoachAction(move, { owner: USER_A, rules: STAMP, tz: "UTC" });
    if (applied.status !== "applied") throw new Error(applied.reason);
    bindAccount(USER_B);
    await expect(undoCoachAction(move.actionId, applied.token, { owner: USER_A })).rejects.toThrow();
    expect(mocks.saveMealEdit).toHaveBeenCalledTimes(1);
  });
});

describe("JG-004 (S2) — Dash log_meal mints fresh random entryId on replay after cache eviction", () => {
  it("companion: repeating the same log_meal actionId while cached in localStorage commits only once", async () => {
    const action: CoachAction = {
      actionId: "act-log-cached",
      kind: "log_meal",
      date: DATE,
      slot: "meal-1",
      at: "12:30",
      items: [grounded({ name: "Chicken breast" })],
      flagged: [],
    };

    const first = await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC" });
    const second = await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC" });
    expect(first.status).toBe("applied");
    expect(second.status).toBe("applied");
    expect(mocks.commitLogEntry).toHaveBeenCalledTimes(1);
  });

  it("JG-004: replaying the same log_meal actionId after localStorage eviction reuses a deterministic entry_id", async () => {
    const action: CoachAction = {
      actionId: "act-log-replay-1",
      kind: "log_meal",
      date: DATE,
      slot: "meal-1",
      at: "12:30",
      items: [grounded({ name: "Chicken breast" })],
      flagged: [],
    };

    await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC" });
    // Simulate >50 actions evicting the localStorage ring or replay from a second device.
    storage.clear();
    await applyCoachAction(action, { owner: USER_A, rules: STAMP, tz: "UTC" });

    expect(mocks.commitLogEntry).toHaveBeenCalledTimes(2);
    const firstEntryId = mocks.commitLogEntry.mock.calls[0]?.[0]?.entry_id;
    const secondEntryId = mocks.commitLogEntry.mock.calls[1]?.[0]?.entry_id;
    expect(firstEntryId).toBeTruthy();
    // Expected: entry_id is derived deterministically from action.actionId so /api/log/commit deduplicates.
    expect(secondEntryId).toBe(firstEntryId);
  });
});

describe("JG-009 (S3) — Dash system prompt gates set_shopping_focus when Shopping is disabled", () => {
  const emptyConstraints = {
    avoid_allergens: [],
    banned_categories: [],
    avoid_food_ref_ids: [],
    conditions: [],
    custom_rules: [],
    notes: "",
  };

  it("companion: buildSystemPrompt omits add_to_shopping_list when shoppingEnabled is false", () => {
    const prompt = buildSystemPrompt({
      constraints: emptyConstraints,
      today: DATE,
      shoppingEnabled: false,
    });
    expect(prompt).not.toContain("add_to_shopping_list");
  });

  it("JG-009: buildSystemPrompt omits set_shopping_focus when shoppingEnabled is false", () => {
    const prompt = buildSystemPrompt({
      constraints: emptyConstraints,
      today: DATE,
      shoppingEnabled: false,
    });
    // Contract in lib/coach/actions/set-shopping-focus.ts:2-6:
    // "the prompt only describes this kind when the account has access"
    expect(prompt).not.toContain("set_shopping_focus");
  });
});
