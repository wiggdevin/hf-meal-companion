// The app picks most meals on the phone and does not save them. The coach reads the phone's copy, so it knows the meals on Today.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hydrateShowCard } from "@/lib/coach/blocks/show-card";
import { planRead, withoutPlanReports } from "@/lib/coach/plan-report";
import { shownDayFrom, type ShownDay } from "@/lib/coach/shown-day";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { buildCoachContext, renderCoachContext } from "@/lib/server/coach-context";
import { defaultPorts } from "@/lib/server/coach-ports";
import { accountClock, RULE_MARK, UNSEEN_PLATES } from "@/lib/server/day-context";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import type { FoodComponent, ResolvedDay, ResolvedSlot, Store } from "@/lib/types";
import { MEAL_1_OVERRIDE, MONDAY, seeded } from "./context-fixtures";

const phone = vi.hoisted(() => ({ store: null as unknown, eligible: vi.fn(), recipes: vi.fn() }));
vi.mock("@/lib/store", async (orig) => ({ ...(await orig<typeof import("@/lib/store")>()), loadStore: () => phone.store, getFoods: () => ({}) }));
vi.mock("@/lib/foods/eligible-client", () => ({ loadEligibleLocalFoodIds: phone.eligible }));
vi.mock("@/lib/today/resolve-inputs", async (orig) => { const real = await orig<typeof import("@/lib/today/resolve-inputs")>(); return { todayResolveInputs: vi.fn(real.todayResolveInputs) }; });
vi.mock("@/lib/recipes/accepted-client", () => ({ loadAcceptedRecipeSelections: phone.recipes }));
const { readShownDay } = await import("@/lib/coach/shown-day-client");
const { todayResolveInputs } = await import("@/lib/today/resolve-inputs");

const MSG = "3f1b1a2c-0000-4000-8000-000000000301";
const SALMON: ShownDay["slots"][number] = { slot: "meal-3", title: "Salmon and rice", clear: true, macros: [610, 42, 58.5, 21],
  items: [{ name: "Salmon fillet", qty: 170, unit: "g", macros: [350, 38, 0, 21] }, { name: "White rice", qty: 200, unit: "g", macros: [260, 4, 58.5, 0] }] };
const shown = (slots: ShownDay["slots"] = [SALMON], date = MONDAY): ShownDay => ({ date, slots });
const row = (over: Record<string, unknown>) => ({ plan_days: [{ day_type_override: "rest", floor_day: false, swaps: {}, slot_notes: {}, item_overrides: {}, eaten_slots: {}, ...over }] });
const context = (shownDay?: ShownDay, extra?: Record<string, unknown[]>) => {
  const client = seeded({ user_settings: [{ meals_per_day: 4 }], ...extra });
  return buildCoachContext(client, client, "u1", accountClock({ threadId: null, messageId: MSG, text: "What is for dinner?",
    now: `${MONDAY}T15:00:00.000Z`, tz: "UTC", ...(shownDay ? { shownDay } : {}) }, 0));
};
const slotOf = async (slot: string, ...args: Parameters<typeof context>) => (await context(...args)).day.slots.find((s) => s.slot === slot);

describe("the coach's day", () => {
  it("holds the meals the phone shows, and can draw their card", async () => {
    const ctx = await context(shown()), text = renderCoachContext(ctx);
    expect(ctx.day.slots.find((s) => s.slot === "meal-3")).toMatchObject({ state: "pending", title: "Salmon and rice", totals: { kcal: 610, protein: 42 },
      items: ["170 g Salmon fillet - 350 kcal 38P 0C 21F", "200 g White rice - 260 kcal 4P 58.5C 0F"] });
    expect(text).toContain("Salmon and rice"); expect(text).not.toContain(RULE_MARK);
    expect(JSON.stringify(hydrateShowCard("c1", { parts: [{ part: "meal", slot: "meal-3" }] }, ctx))).toContain("Salmon fillet");
  });
  it("keeps what was eaten and what was skipped as the server holds it", async () => {
    const plates = shown([{ ...SALMON, slot: "meal-1" }, { ...SALMON, slot: "meal-4" }]);
    const extra = row({ item_overrides: { "meal-1": MEAL_1_OVERRIDE, "meal-4": { baseMealId: null, components: [], cleared: true } },
      eaten_slots: { "meal-1": { eaten_at: `${MONDAY}T12:00:00.000Z`, changed_at: `${MONDAY}T12:00:00.000Z` } } });
    expect(await slotOf("meal-1", plates, extra)).toMatchObject({ state: "eaten", title: "Chicken and rice" });
    expect(await slotOf("meal-4", plates, extra)).toMatchObject({ state: "empty", title: "Skipped", skipped: true });
  });
  it("keeps the saved meal of the server, except under a recipe planned for the slot", async () => {
    const saved = row({ item_overrides: { "meal-3": MEAL_1_OVERRIDE } });
    expect(await slotOf("meal-3", shown(), saved)).toMatchObject({ title: "Chicken and rice" });
    expect(await slotOf("meal-3", shown([{ ...SALMON, recipe: true }]), saved)).toMatchObject({ title: "Salmon and rice" });
  });
  it("is told when Today marks a meal, and draws no card for it", async () => {
    const ctx = await context(shown([{ ...SALMON, clear: false }]));
    expect(renderCoachContext(ctx)).toContain(RULE_MARK);
    expect(hydrateShowCard("c1", { parts: [{ part: "meal", slot: "meal-3" }] }, ctx)).toBeNull();
  });
  it("says how many foods of a long meal are not listed", async () => {
    const ctx = await context(shown([{ ...SALMON, items: Array.from({ length: 12 }, () => SALMON.items[0]), more: 3 }]));
    expect(renderCoachContext(ctx)).toContain("and 3 more, not listed here");
    expect(JSON.stringify(hydrateShowCard("c1", { parts: [{ part: "meal", slot: "meal-3" }] }, ctx))).toContain('"partialItems":true');
  });
  it("says it cannot see a meal that the phone did not send", async () => {
    expect(renderCoachContext(await context(shown(["meal-1", "meal-2", "meal-3", "meal-4"].map((slot) => ({ ...SALMON, slot: slot as "meal-1" })))))).not.toContain(UNSEEN_PLATES);
    expect(renderCoachContext(await context(shown()))).toContain(UNSEEN_PLATES);
    for (const none of [undefined, shown([]), shown([SALMON], "2026-09-15")]) {
      const ctx = await context(none);
      expect(ctx.day.slots.find((s) => s.slot === "meal-3")).toMatchObject({ state: "empty" });
      expect(renderCoachContext(ctx)).toContain(UNSEEN_PLATES);
    }
  });
  it("answers get_plan for the day on screen with the same meals", async () => {
    const client = seeded({ user_settings: [{ meals_per_day: 4 }], ...row({}) });
    const ports = defaultPorts(client, client, () => MSG, { tz: "UTC", date: MONDAY, now: `${MONDAY}T15:00:00.000Z`, shown: shown() });
    const plan = await ports.dayPlan("u1", MONDAY) as { slots: { slot: string; title: string }[] };
    expect(plan.slots.find((s) => s.slot === "meal-3")?.title).toBe("Salmon and rice");
    expect(await ports.dayPlan("u1", "2026-09-15")).toMatchObject({ slots_note: UNSEEN_PLATES });
  });
  it("still has a meal checked that the phone calls clear, since its food rules can be old", async () => {
    const noodles = shown([{ ...SALMON, title: "Peanut Noodles", clear: true }]), said = "On September 14, your meal 3 is Peanut Noodles.";
    const client = seeded({ user_settings: [{ meals_per_day: 4 }], ...row({}) });
    const ports = defaultPorts(client, client, () => MSG, { tz: "UTC", date: MONDAY, now: `${MONDAY}T15:00:00.000Z`, shown: noodles });
    const read = planRead(await ports.dayPlan("u1", MONDAY))!;
    expect(withoutPlanReports(said, [read])).toBe(said);
    expect(withoutPlanReports(said, [{ ...read, slots: read.slots.map(({ from_phone: _f, ...slot }) => slot) }]), "a meal of the server").toBe("");
    expect(renderCoachContext(await context(noodles))).not.toContain("from_phone");
  });
});

describe("the phone's copy", () => {
  const line = (name: string): FoodComponent => ({ name, qty: 170.04, unit: "g", role: "protein", macros: { kcal: 349.6, protein: 38.04, carbs: 0, fat: 21 } });
  const slot = (over: Partial<ResolvedSlot>): ResolvedSlot => ({ slot: "meal-3", time: "18:00", label: "Meal 3", eaten: false, macros: line("").macros,
    meal: { id: "m", name: "Salmon" } as ResolvedSlot["meal"], components: [line("Salmon fillet")], ...over });
  const day = (...slots: ResolvedSlot[]) => ({ date: MONDAY, slots } as unknown as ResolvedDay);
  it("carries the open plates only, rounded and bounded", () => {
    expect(shownDayFrom(day(slot({}), slot({ slot: "meal-1", eaten: true }), slot({ slot: "meal-2", meal: null })))).toEqual({ date: MONDAY, slots: [
      { slot: "meal-3", title: "Salmon", clear: true, macros: [350, 38, 0, 21], items: [{ name: "Salmon fillet", qty: 170, unit: "g", macros: [350, 38, 0, 21] }] }] });
    expect(shownDayFrom(day(slot({ ruleMark: { verdict: "blocked", reason: "On Avoid" } })))?.slots[0].clear).toBe(false);
    expect(shownDayFrom(day(slot({ meal: { id: "recipe:7", name: "Salmon" } as ResolvedSlot["meal"] })))?.slots[0].recipe).toBe(true);
    const long = shownDayFrom(day(slot({ components: Array.from({ length: 15 }, () => line("x".repeat(300))) })))!.slots[0];
    expect([long.items.length, long.more, long.items[0].name.length, long.items[0].name.endsWith("\u2026")]).toEqual([12, 3, 120, true]);
    const huge = slot({ components: Array.from({ length: 12 }, () => line("x".repeat(120))) });
    expect(shownDayFrom(day(huge, { ...huge, slot: "meal-4" }, { ...huge, slot: "meal-5" }))).toBeUndefined();
  });
  it("never costs the person their question when it is malformed", () => {
    const base = { threadId: null, messageId: MSG, text: "What is for dinner?" };
    expect(coachTurnRequestSchema.parse({ ...base, shownDay: shown() }).shownDay).toEqual(shown());
    for (const bad of ["x", { date: "soon", slots: [] }, shown([{ ...SALMON, macros: [-1, 0, 0, 0] }])]) {
      expect(coachTurnRequestSchema.parse({ ...base, shownDay: bad })).toMatchObject(base);
      expect(coachTurnRequestSchema.parse({ ...base, shownDay: bad }).shownDay).toBeUndefined();
    }
  });
});

describe("reading the phone's copy", () => {
  const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
  const titles = (day: ShownDay | undefined) => day?.slots.map((s) => s.title);
  beforeEach(async () => {
    unbindAccount(); phone.eligible.mockReset().mockResolvedValue(new Set()); phone.recipes.mockReset().mockResolvedValue([] as AcceptedRecipeSelection[]);
    const { defaultSettings } = await vi.importActual<typeof import("@/lib/store")>("@/lib/store");
    phone.store = { version: 1, firstOpenedAt: `${MONDAY}T00:00:00.000Z`, settings: { ...defaultSettings(), ruleReviewReady: true }, foods: {},
      days: { [MONDAY]: { date: MONDAY, itemOverrides: { "meal-1": MEAL_1_OVERRIDE } } } } as unknown as Store;
  });
  it("sends the plates of the day on screen", async () => {
    expect(titles(await readShownDay(bindAccount(A), MONDAY))).toEqual(["Chicken and rice"]);
  });
  it("sends nothing from an account that was left while it read", async () => {
    const h = bindAccount(A);
    phone.eligible.mockImplementation(async () => { unbindAccount(); bindAccount(B); return new Set(); });
    expect(await readShownDay(h, MONDAY)).toBeUndefined();
    phone.eligible.mockRejectedValue(new Error("offline"));
    expect(await readShownDay(bindAccount(B), MONDAY)).toBeUndefined();
    phone.eligible.mockResolvedValue(new Set());
    const again = bindAccount(A); expect(titles(await readShownDay(again, MONDAY))).toEqual(["Chicken and rice"]);
    phone.eligible.mockImplementation(async () => { unbindAccount(); bindAccount(B); return new Set(); });
    expect(await readShownDay(again, MONDAY)).toBeUndefined();
  });
  it("builds the day under the same conditions as Today, and works for an account with recipes off", async () => {
    phone.recipes.mockRejectedValue(new Error("not found", { cause: 404 }));
    expect(titles(await readShownDay(bindAccount(A), MONDAY))).toEqual(["Chicken and rice"]);
    expect(vi.mocked(todayResolveInputs).mock.lastCall?.[2]).toMatchObject({ ruleReviewReady: true, recipeAccessEnabled: true });
    (phone.store as Store).settings.ruleReviewReady = false; await readShownDay(bindAccount(A), MONDAY);
    expect(vi.mocked(todayResolveInputs).mock.lastCall?.[2]).toMatchObject({ ruleReviewReady: false });
  });
  it("does not hold the question back, and uses its last read of the day", async () => {
    const h = bindAccount(A);
    phone.eligible.mockReturnValue(new Promise(() => {}));
    expect(await readShownDay(h, MONDAY, 5)).toBeUndefined();
    phone.eligible.mockResolvedValue(new Set()); await readShownDay(h, MONDAY);
    phone.recipes.mockRejectedValue(new Error("offline"));
    expect(titles(await readShownDay(h, MONDAY, 5))).toEqual(["Chicken and rice"]);
    expect(await readShownDay(h, "2026-09-15", 5)).toBeUndefined();
  });
});
