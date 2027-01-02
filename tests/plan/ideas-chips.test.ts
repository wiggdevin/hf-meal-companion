import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai/typesafe", () => ({ systemOne: vi.fn(async () => null) }));

import { composedActions } from "@/components/CoachComposedCard";
import { coachActionSchema } from "@/lib/coach/actions";
import { fitScore, suggestOptions, type SuggestPorts } from "@/lib/coach/suggest";
import type { PoolInputs } from "@/lib/coach/suggest-pool";
import type { OnHandEntry } from "@/lib/coach/suggest-shape";
import type { Food } from "@/lib/foods";
import { STARTERS, starterFood } from "@/lib/foods/starter";
import { affinity } from "@/lib/meals/affinity";
import { proteinKind } from "@/lib/meals/parts";
import { bestPerAnchor, rankPlates } from "@/lib/meals/plate";
import {
  capExcludeIds, chipInput, LIGHT_SCALE, MAX_EXCLUDE_IDS, NO_QUICK_MESSAGE, ON_HAND_COPY,
  ON_HAND_EMPTY_MESSAGE, ON_HAND_NO_FIT_MESSAGE, type PlanChip,
} from "@/lib/plan/chips";
import { plateMinutes } from "@/lib/plan/prep-minutes";
import { datesFrom } from "@/tests/meals/_helpers";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { eats, F, MAIN } from "@/tests/helpers/meal-foods";
import { inputsFor, openSnapshot, ownFood } from "@/tests/helpers/open-snapshot";

const UUID_RE = /^[0-9a-f-]{36}$/;
const DATE = "2026-10-08";
const CLOSED = eats(F.eggs, F.yogurt, F.chicken, F.tofu, F.tuna, F.blackBeans, F.rice, F.bread,
  F.oats, F.tortilla, F.broccoli, F.spinach, F.banana, F.blueberries, F.oliveOil, F.avocado);
const uuidFor = (id: string) => {
  let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hex = h.toString(16).padStart(8, "0"); return `${hex}-0000-4000-8000-${hex}0000`;
};
const refsOf = (ids: readonly string[]) => Object.fromEntries(ids.map((id) => [id, uuidFor(id)]));
const uRefsOf = (ids: readonly string[]) => Object.fromEntries(ids.map((id, i) =>
  [id, { foodRefId: uuidFor(id), catalogFoodRevisionId: 1000 + i }]));
const ports = (pool: PoolInputs, over: Partial<SuggestPorts> = {}): SuggestPorts => ({
  userId: "u1", profile: TEST_PROFILE, target: async () => MAIN, searchFoods: async () => [],
  ideasPool: async () => pool, poolRefs: async () => refsOf(Object.keys(pool.foods)),
  universeRefs: async (_u, ids) => uRefsOf(ids), slotClock: async () => "12:30", ...over,
});
const closed = (foods = CLOSED): PoolInputs => ({ foods });
const run = (chip: PlanChip, pool = closed(), over: Partial<SuggestPorts> = {}, excludeIds?: string[]) =>
  suggestOptions(chipInput({ chip, slot: "meal-2", date: DATE, excludeIds }), ports(pool, over));
const STARTER_FOODS = Object.fromEntries(STARTERS.filter((s) => s.default).map((s) => starterFood(s.id, "eats")).map((f) => [f.id, f]));
const leads = (cards: readonly { items: readonly { name: string; part?: string }[] }[]) => cards.map((c) => c.items.find((i) => i.part === "anchor")!.name);
const onHand = (entries: OnHandEntry[]) => ({ onHand: async () => entries });

describe("chips answer in code", () => {
  it("obeys choose, protein, light, quick15 and surprise contracts", async () => {
    const [a, b] = await Promise.all([run("choose"), run("choose")]);
    expect([a.length, a.map((c) => c.ideaId), new Set(a.map((c) => c.ideaId)).size])
      .toEqual([3, b.map((c) => c.ideaId), 3]);
    for (const c of a) {
      expect([/\+/.test(c.ideaId ?? ""), c.wish !== "meal"]).toEqual([true, true]);
      expect(c).toMatchObject({ provenance: { ai: false, source: "app" }, fitsTarget: true });
    }
    const protein = await run("protein");
    expect(protein.length > 0 && protein.every((c) => c.totals.protein >= MAIN.protein * 0.9)).toBe(true);
    const light = await run("light");
    expect(light.length > 0 && light.every((c) => c.target.kcal === Math.round(MAIN.kcal * LIGHT_SCALE)
      && c.target.protein === MAIN.protein && c.totals.kcal < MAIN.kcal * 0.9
      && c.totals.protein >= MAIN.protein * 0.9)).toBe(true);
    const quick = await run("quick15");
    expect(quick.length > 0 && quick.every((c) => c.prepMinutes! <= 15
      && plateMinutes(c.items.map((i) => ({ name: i.name }))) === c.prepMinutes)).toBe(true);
    const slow = await run("quick15", closed(eats(F.chicken, F.rice, F.broccoli, F.oliveOil)));
    expect([slow.length, slow.message]).toEqual([0, NO_QUICK_MESSAGE]);
    const usual = a[0].items.find((i) => i.part === "anchor")!.name.toLowerCase();
    const surprise = await run("surprise", { foods: CLOSED, evidence: { accountId: "u1", computedAt: `${DATE}T00:00:00Z`,
      history: { [usual]: { lunch: 1, dinner: 1, breakfast: 1, snack: 1 } } } });
    expect(surprise[0].items.find((i) => i.part === "anchor")!.name.toLowerCase()).not.toBe(usual);
  });

  it("offers foods that belong at the meal, and different kinds of protein while they fit", async () => {
    const alike: string[] = [], strange: string[] = [];
    const meatless = Object.fromEntries(Object.entries(STARTER_FOODS).filter(([, f]) => !/chicken|turkey|beef|salmon|tuna|cod/i.test(f.name)));
    for (const foods of [STARTER_FOODS, meatless]) for (const date of datesFrom("2026-12-31", 14)) for (const [clock, occasion] of [["08:00", "breakfast"], ["12:30", "lunch"], ["18:30", "dinner"]] as const) {
      // With no meat or fish, only tofu, tempeh and edamame reach this protein at lunch and dinner.
      for (const chip of foods === meatless && occasion !== "breakfast" ? [] : (["choose", "surprise"] as const)) {
        const cards = await suggestOptions(chipInput({ chip, slot: "meal-2", date }), ports({ foods }, { slotClock: async () => clock }));
        const names = leads(cards), said = `${date} ${clock} ${names.join(", ")}`;
        expect(cards).toHaveLength(3);
        // 0.15 is "never at this meal" in the food table: chicken or tuna for breakfast.
        if (names.some((name) => affinity({ name } as Food, occasion, false).score <= 0.15)) strange.push(said);
        // The sheet hides a card that does not fit, so a second fish that fits is worth more than a tofu that does not.
        if (cards.some((c) => !c.fitsTarget) && new Set(names.map((name) => proteinKind({ name }))).size < 3) alike.push(said);
      }
    }
    expect([strange, alike]).toEqual([[], []]);
  });

  it("fills the sheet with what fits before it asks for a new kind of protein", async () => {
    const fish = Object.fromEntries(Object.entries(STARTER_FOODS).filter(([, f]) => !/chicken|turkey|beef/i.test(f.name)));
    const shown = await Promise.all(datesFrom("2026-12-31", 14).map(async (date) =>
      (await suggestOptions(chipInput({ chip: "choose", slot: "meal-2", date }), ports({ foods: fish }))).filter((c) => c.fitsTarget)));
    expect(shown.filter((cards) => cards.length === 3).length).toBeGreaterThanOrEqual(12);
  });

  it("keeps a food to use up among the choices, whoever's turn it is", async () => {
    const { name } = starterFood("egg-white", "eats"), focus = async () => ({ coverageOf: (items: readonly { key: string; kcal: number }[]) =>
      items.reduce((sum, i) => sum + (i.key === name.toLowerCase() ? i.kcal : 0), 0) / items.reduce((sum, i) => sum + i.kcal, 0) });
    const shown = await Promise.all(datesFrom("2026-12-31", 14).map(async (date) => leads(await suggestOptions(
      chipInput({ chip: "choose", slot: "meal-2", date }), ports({ foods: STARTER_FOODS }, { slotClock: async () => "08:00", focus })))));
    expect(shown.filter((names) => names.includes(name)).length).toBeGreaterThanOrEqual(12);
  });

  it("does not open a surprise with the food the person likes most, and says the fit from the macros", async () => {
    const { name } = starterFood("tofu-firm", "eats"), taste = { [name.toLowerCase()]: { base: 0.8 } };
    const days = await Promise.all(datesFrom("2026-12-31", 14).map((date) => suggestOptions(chipInput({ chip: "surprise", slot: "meal-2", date }), ports({ foods: STARTER_FOODS, taste }))));
    expect(days.filter((cards) => leads(cards)[0] === name)).toEqual([]);
    for (const c of days.flat()) expect(c.rankNote).toBe(`fits ${Math.round(fitScore(c.totals, c.target) * 100)} %`);
  });

  it("filters before best-per-anchor, excludes Not-this ids and caps excludeIds under 2 KB", async () => {
    const one = eats(F.eggs, F.rice, F.bread, F.toast, F.broccoli, F.spinach, F.oliveOil);
    const f1 = await run("choose", closed(one)), r1 = await run("choose", closed(one), {}, f1.map((c) => c.ideaId!));
    expect([f1.length > 0, r1.length > 0, r1.every((c) => !f1.some((s) => s.ideaId === c.ideaId)
      && c.items.some((i) => i.name.startsWith("Eggs")))]).toEqual([true, true, true]);
    const tofu = eats(F.tofu, F.rice, F.bread, F.broccoli, F.spinach, F.oliveOil);
    const [best] = bestPerAnchor(rankPlates({ date: DATE, slot: "meal-2", occasion: "lunch", target: MAIN, foods: tofu }).plates);
    const quick = await run("quick15", closed(tofu)), shown = await run("choose"), ids = shown.map((c) => c.ideaId!);
    const refill = await run("choose", closed(), {}, ids);
    const many = Array.from({ length: 100 }, (_, i) => `food:${"x".repeat(60)}-${i}`), kept = capExcludeIds(many);
    expect([plateMinutes(best.rows.map((r) => r.food)) > 15, quick.length, quick[0].prepMinutes! <= 15,
      quick[0].items.map((i) => i.name), refill.length > 0 && refill.every((c) => !ids.includes(c.ideaId!)),
      kept.length <= MAX_EXCLUDE_IDS, kept.at(-1), Buffer.byteLength(JSON.stringify({ chip: "choose", slot: "meal-1",
        date: "2026-10-17", zone: "America/Los_Angeles", excludeIds: kept })) < 2048])
      .toEqual([true, 1, true, expect.arrayContaining(["Tofu, firm", "Bread, whole wheat"]), true, true, many.at(-1), true]);
  });

  it("handles Use what I have empty, admitted, outside-pool and mixed-with-Favorites cases", async () => {
    const empty = await run("on_hand", closed(), onHand([]));
    expect([empty.message, empty.offer, empty.every((c) => c.sourceNote === ON_HAND_COPY.favored)])
      .toEqual([ON_HAND_EMPTY_MESSAGE, "add_items", true]);
    const full = await run("on_hand", closed(), onHand([
      { name: "eggs", source: "pantry_photo" }, { name: "bread", source: "list" }, { name: "spinach", source: "pantry" },
      { name: "avocado", source: "pantry" }, { name: "tuna", source: "pantry" },
      { name: "tortilla", source: "list" }, { name: "rice", source: "list" },
    ]));
    const allowed = new Set(["Eggs, whole, cooked", "Bread, whole wheat", "Spinach, cooked", "Avocado",
      "Tuna, canned in water", "Corn tortilla", "Rice, white, cooked"]);
    expect([full.length > 0, full.message, full.every((c) => c.items.every((i) => allowed.has(i.name))
      && Object.values(ON_HAND_COPY).includes(c.sourceNote ?? ""))]).toEqual([true, undefined, true]);
    const eggs = full.find((c) => c.items.some((i) => i.name.startsWith("Eggs")));
    if (eggs) expect(eggs.sourceNote).toBe(ON_HAND_COPY.pantry_photo);
    const outside = await run("on_hand", closed(), onHand([{ name: "pork belly", source: "pantry" }]));
    expect([outside.every((c) => c.items.every((i) => !/pork/i.test(i.name))), outside.message])
      .toEqual([true, ON_HAND_NO_FIT_MESSAGE]);
    const mixed = await run("on_hand", closed(), onHand([{ name: "chicken", source: "list" }]));
    expect(mixed.length > 0 && mixed.every((c) => c.items.some((i) => i.name.startsWith("Chicken"))
      && c.sourceNote === ON_HAND_COPY.list)).toBe(true);
  });
});

describe("placeable universe cards and Jev fallback", () => {
  const open = () => inputsFor(openSnapshot());
  it("drops unresolved/failed universe cards without crowding Favored, batches once and emits valid actions", async () => {
    const unresolved = await run("choose", open(), { universeRefs: undefined });
    expect(unresolved.every((c) => c.items.every((i) => UUID_RE.test(i.foodRefId ?? "")
      && !i.foodRefId?.startsWith("universe:")))).toBe(true);
    const pfx = "aaaaaaaa-0000-4000-8000-00000000000";
    const favored = [
      ownFood(`${pfx}1`, "Chicken breast, roasted", "protein", [31, 0, 3.6]),
      ownFood(`${pfx}2`, "Rice, white, cooked", "carb", [2.7, 28, 0.3]),
      ownFood(`${pfx}3`, "Broccoli, steamed", "carb", [2.4, 7, 0.4]), ownFood(`${pfx}4`, "Olive oil", "fat", [0, 0, 100]),
    ];
    const pool = inputsFor(openSnapshot({ favored }), favored), favoredIds = new Set(favored.map((r) => r.food.id));
    const top = bestPerAnchor(rankPlates({ date: DATE, slot: "meal-2", occasion: "lunch", target: MAIN,
      foods: pool.foods, evidence: pool.evidence, taste: pool.taste, open: pool.ranking }).plates).slice(0, 12);
    expect(top.some((p) => p.rows.some((r) => !favoredIds.has(r.food.id)))).toBe(true);
    const kept = await run("choose", pool, { universeRefs: undefined,
      poolRefs: async () => Object.fromEntries(favored.map((r) => [r.food.id, r.food.id])) });
    expect(kept.length > 0 && kept.every((c) => c.items.every((i) => favoredIds.has(i.foodRefId ?? "")))).toBe(true);
    const resolver = vi.fn(async (_u: string, ids: readonly string[]) => uRefsOf(ids));
    const resolved = await run("choose", open(), { universeRefs: resolver });
    expect([resolver.mock.calls.length, resolved.length]).toEqual([1, 3]);
    for (const c of resolved) {
      const action = composedActions(c, "meal-2", { date: DATE, at: "12:30" }, () => crypto.randomUUID()).slot!;
      expect([action.kind, coachActionSchema.safeParse(action).success]).toEqual(["set_slot_meal", true]);
      expect(c.items.every((i) => UUID_RE.test(i.foodRefId ?? "") && !i.foodRefId?.startsWith("universe:")
        && typeof i.catalogFoodRevisionId === "number")).toBe(true);
    }
    const failed = await run("choose", open(), { universeRefs: async () => { throw new Error("db down"); } });
    expect(failed.every((c) => c.items.every((i) => !i.foodRefId?.startsWith("universe:")))).toBe(true);
  });

  it("calls Jev once for >=5 plates and falls back on abort, error, coach error or timeout", async () => {
    const jev = vi.fn(async (p: { questions: Record<string, unknown> }) => Object.fromEntries(
      Object.keys(p.questions).map((k, i) => [k, { type: "score" as const, score: i % 3,
        legend: { "0": "not", "1": "acceptable", "2": "natural" },
        probabilities: { "0": 0, "1": 0, "2": 1 }, confidence: 1 }])));
    expect([await run("choose", open(), { systemOne: jev as unknown as SuggestPorts["systemOne"] }),
      jev.mock.calls.length][1]).toBe(1);
    const formulaIds = (await run("choose", open(), { systemOne: async () => null })).map((c) => c.ideaId);
    for (const systemOne of [async () => { throw Object.assign(new Error("x"), { name: "AbortError" }); },
      async () => { throw new TypeError("bad answer"); }] as SuggestPorts["systemOne"][]) {
      expect((await run("choose", open(), { systemOne })).map((c) => c.ideaId)).toEqual(formulaIds);
    }
    const coachPool = open();
    const coach = (systemOne: SuggestPorts["systemOne"]) => suggestOptions({ kind: "meal", count: 3, slot: "meal-2" }, {
      userId: "u1", profile: TEST_PROFILE, target: async () => MAIN, searchFoods: async () => [], eatsNames: async () => [],
      openWorld: async () => coachPool, poolRefs: async () => ({}), universeRefs: async (_u, ids) => uRefsOf(ids), systemOne });
    const coachFormula = await coach(async () => null), coachBroken = await coach(async () => { throw new Error("HTTP 500"); });
    const started = Date.now();
    const slow = await run("choose", open(), { systemOne: () => new Promise(() => undefined), jevDeadlineMs: 50 });
    expect([coachBroken.length, coachBroken.map((c) => c.items.map((i) => i.name)),
      Date.now() - started < 1_500, slow.map((c) => c.ideaId), slow.every((c) => c.provenance?.source === "app")])
      .toEqual([3, coachFormula.map((c) => c.items.map((i) => i.name)), true, formulaIds, true]);
  });
});
