// Phase 18 W8: open food-world layout (acceptances 1, 2, 3, 5, 8, 11 + reason chips).
import { describe, expect, it, vi } from "vitest";
import type { Food } from "@/lib/foods";
import { baseFoodName } from "@/lib/foods/base-name";
import { planMealsForDay } from "@/lib/foods/layout-plan";
import { deriveItem } from "@/lib/foods/universe/derive";
import { universeIdOf } from "@/lib/foods/universe/food";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { admitUniverse, avoidFamilies } from "@/lib/foods/world/admission";
import { ownPlateEvidence, universePlateEvidence } from "@/lib/foods/world/plate-evidence";
import { snapshotFoodsV3 } from "@/lib/foods/world/snapshot-foods";
import { planDay } from "@/lib/meals/day";
import { livePool, openWorldInputs, REASON_CHIP_COPY, type OpenWorldInputs } from "@/lib/meals/open-world";
import { mealFamily, partsOf } from "@/lib/meals/parts";
import { rankPlates } from "@/lib/meals/plate";
import { quantizeZ, tasteMultiplier } from "@/lib/meals/preference";
import { sizePlateStats } from "@/lib/meals/size";
import { onZGrid, parseMealSnapshotV3, type PlateRuleKey } from "@/lib/meals/snapshot-v3";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { checkPlateRules } from "@/lib/policy/plate-rules";
import { device, inputsFor, ITEMS, openSnapshot, overTheWire, ownFood, UNIVERSE_PARTS } from "@/tests/helpers/open-snapshot";
import { BUTTER, CHICKEN, layoutDay, RICE, TOFU, topUniverseId, wireOpen, YOGURT } from "./_fixtures";
import { datesFrom, FOUR_SLOTS, SIX_SLOTS } from "./_helpers";
vi.setConfig({ testTimeout: 120_000 });
const dates = (n: number) => datesFrom("2026-10-06", n), clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const avoidMark = (name: string, id = "avoid"): Record<string, Food> => ({ [id]: { id, name, role: "protein", unit: "g",
  perUnit: { protein: 0.24, carbs: 0, fat: 0.003 }, status: "avoid", updatedAt: "2026-10-06" } });
describe("W8 open food-world layout (acceptances 1, 2, 3, 5, 8, 11 + chips)", () => {
  it("fills 30 dates with no Favored foods, matches server over 200 dates, and keeps 0.01 quantum", () => {
    const empty = inputsFor(openSnapshot());
    for (const d of dates(30)) { const p = layoutDay(d, empty);
      expect([d, p.shortages, p.meals.map((r) => r.slot)]).toEqual([d, [], FOUR_SLOTS.map((s) => s.id)]); }
    const taste = { m: 14, identities: ITEMS.filter((_, i) => i % 9 === 0).map((it, i) => ({
      key: `u:${it.entry.id}`, name: it.food.name, h: 0.3 + (i % 5) * 0.37, q: i % 2, days180: 2, episodes: 2,
      lastOn: "2026-10-01", provenance: { match: "universe" as const, estimated: false,
        sources: { log: 1, recipe: 0, tick: 0, mixed_dish: 0 }, collapsed: 0,
        choices: { swap_pick: 0, plan_add: 0, shopping_manual: 0 } } })) };
    const snap = openSnapshot({ favored: [CHICKEN, YOGURT], taste, cuisines: ["mediterranean", "south_asian"],
      dislikes: ["t:strong_fish"] });
    const srv = inputsFor(snap, [CHICKEN, YOGURT]), ph = inputsFor(overTheWire(snap), [CHICKEN, YOGURT]);
    expect([ph.taste, Object.keys(srv.taste).length > 10]).toEqual([srv.taste, true]);
    const local = device([CHICKEN, YOGURT]).foods;
    for (const d of dates(200)) expect([d, layoutDay(d, ph, local)]).toEqual([d, layoutDay(d, srv, local)]);
    const raw = [0.285, 0.005, -0.005, 0.015, -0.125, 0.105, 0.795, -0.795, 0.8049, 1 / 3, -2 / 7];
    for (let i = 0, seed = 7; i < 5000; i += 1) {
      seed = (seed * 1103515245 + 12345) % 2147483648; raw.push((seed / 2147483648) * 2 - 1);
    }
    const items = [{ key: "a", amount: 310 }, { key: "b", amount: 190 }];
    for (const v of raw) {
      const s = quantizeZ(v), w = clone({ base: s }).base as number;
      expect([v, onZGrid(w), w, quantizeZ(w)]).toEqual([v, true, s, s]);
      expect(tasteMultiplier(items, { a: { base: w }, b: { base: -w } }, null))
        .toBe(tasteMultiplier(items, { a: { base: s }, b: { base: -s } }, null));
    }
    const bad = clone(snap) as unknown as Record<string, Record<string, Record<string, unknown>>>, id = Object.keys(bad.foods)[0];
    bad.foods[id].z = { base: 0.285 }; expect(parseMealSnapshotV3(bad)).toBeNull();
    bad.foods[id].z = { base: 0.29, occasion: { dinner: 0.125 } }; expect(parseMealSnapshotV3(bad)).toBeNull();
  });
  it("excludes avoided families over 365 dates and matches phone Avoid filtering to server admission", () => {
    const noCh = wireOpen({ avoidNames: ["Chicken breast", "Chicken thigh"] });
    expect(Object.keys(noCh.foods).some((id) => id.includes("chicken-breast"))).toBe(false);
    for (const d of dates(365)) for (const { meal } of layoutDay(d, noCh).meals) for (const p of meal.components) {
      expect(["chicken breast", "chicken thigh"]).not.toContain(baseFoodName(p.name));
    }
    const snap = overTheWire(openSnapshot()), before = openWorldInputs(snap, {}, {});
    const target = topUniverseId(before, 14), family = baseFoodName(before.foods[target].name);
    const local = avoidMark(before.foods[target].name.split(",")[0], "44444444-4444-4444-8444-444444444444");
    expect([Object.keys(openWorldInputs(snap, local, {}).foods).includes(target),
      Object.keys(livePool(before, local)).includes(target)]).toEqual([false, false]);
    for (const d of dates(365)) for (const { meal } of layoutDay(d, before, local).meals) {
      expect([d, meal.components.some((p) => baseFoodName(p.name) === family)]).toEqual([d, false]);
    }
    expect([before.foods["universe:canned-salmon-pink"]?.name,
      Object.keys(livePool(before, avoidMark("Salmon"))).includes("universe:canned-salmon-pink"),
      Object.keys(openWorldInputs(snap, avoidMark("Salmon"), {}).foods).includes("universe:canned-salmon-pink")])
      .toEqual(["Canned salmon, pink", false, false]);
    const names = new Set(ITEMS.flatMap((it) => { const b = baseFoodName(it.row.name);
      return [b, b.split(" ").slice(1).join(" ")].filter(Boolean); }));
    expect(names.size).toBeGreaterThan(100);
    for (const name of names) {
      const srv = new Set(admitUniverse(ITEMS, { profile: EMPTY_PROFILE, preferenceFlags: [],
        avoidFamilies: avoidFamilies([name]) }).admitted.map((id) => `universe:${id}`));
      expect([name, Object.keys(livePool(before, avoidMark(name))).filter((id) => !srv.has(id))]).toEqual([name, []]);
    }
  });
  it("keeps 6-slot search <= 20,000 calls and reports finite p95", () => {
    const open = wireOpen({ favored: [CHICKEN, YOGURT] }, [CHICKEN, YOGURT]);
    const pool = livePool(open, device([CHICKEN, YOGURT]).foods), counts: number[] = [], times: number[] = [];
    for (const d of dates(60)) {
      sizePlateStats.calls = 0; const t0 = performance.now();
      expect(planDay(d, SIX_SLOTS, pool, undefined, open.evidence, open.taste, open.ranking).plates).toHaveLength(6);
      times.push(performance.now() - t0); counts.push(sizePlateStats.calls);
    }
    const maxSizePlate = Math.max(...counts), p95 = [...times].sort((a, b) => a - b)[Math.floor(times.length * 0.95)];
    (globalThis as { __W8_SCORING__?: unknown }).__W8_SCORING__ = { p95Ms: p95, maxSizePlate };
    expect([maxSizePlate <= 20_000, Number.isFinite(p95)]).toEqual([true, true]);
  });
  it("enforces kosher meat/dairy rule over 365 dates, real admission (JC-007), and positive control (A060)", () => {
    const kosher = (fav: typeof CHICKEN[]) => {
      const base = openSnapshot({ flags: ["kosher"] }), admittedRefIds = fav.map((r) => r.userRefId).sort();
      const plateRules: PlateRuleKey[] = ["kosher_meat_dairy"];
      const own = fav.map((r) => ({ id: r.food.id, food: r.food, parts: partsOf(r.food),
        family: mealFamily(r.food.name)?.key ?? null, userRefId: r.userRefId, catalogRefId: null }));
      return { ...base, plateRules, admittedRefIds, foods: snapshotFoodsV3({ own, admittedRefIds,
        admittedUniverseIds: base.admittedUniverseIds, plateRules, context: { profile: { m: 0, identities: [] },
          identities: new Map(), dislikes: [], cuisines: [], universeParts: UNIVERSE_PARTS, graph: null,
          prior: { prior: { status: "neutral" as const, reason: "country_unset" as const }, cohort: "national" as const } } }) };
    };
    const fav = [CHICKEN, YOGURT, BUTTER, RICE], open = inputsFor(overTheWire(kosher(fav)), fav), loc = device(fav).foods;
    expect(open.ranking.plateOk).toBeDefined();
    const evOf = (id: string, f: Food) => {
      const u = universeIdOf(id), e = u ? universeEntry(u) : undefined, item = e ? deriveItem(e) : null;
      return item ? universePlateEvidence(item) : ownPlateEvidence(f.name);
    };
    let plates = 0;
    for (const d of dates(365)) for (const { plate } of planDay(d, FOUR_SLOTS, livePool(open, loc),
      undefined, open.evidence, open.taste, open.ranking).plates) {
      plates += 1; const ev = plate.rows.map((r) => evOf(r.food.id, r.food));
      expect([d, plate.name, checkPlateRules(["kosher"], ev),
        ev.some((f) => f.meat === "present") && ev.some((f) => f.dairy === "present")]).toEqual([d, plate.name, { ok: true }, false]);
    }
    expect([plates > 0, openSnapshot({ flags: ["kosher"], favored: [CHICKEN, YOGURT] }).admittedRefIds,
      openSnapshot({ flags: ["vegan"], favored: [CHICKEN, TOFU] }).admittedRefIds,
      openSnapshot({ profile: { ...EMPTY_PROFILE, avoid_allergens: ["dairy"] }, favored: [CHICKEN, YOGURT] }).admittedRefIds])
      .toEqual([true, [], [TOFU.userRefId], [CHICKEN.userRefId]]);
    const cFav = [CHICKEN, BUTTER, RICE], ctrl = inputsFor(overTheWire(kosher(cFav)), cFav), cFoods = device(cFav).foods;
    const MEAT = /\b(chicken|beef|pork|lamb|turkey|veal|ham|bacon)\b/i;
    const DAIRY = /\b(butter|milk|cheese|yogurt|cream|whey|ghee)\b/i;
    const mixed = (rows: readonly { food: Food }[]) => rows.some((r) => MEAT.test(r.food.name))
      && rows.some((r) => DAIRY.test(r.food.name));
    const rank = (ranking: OpenWorldInputs["ranking"]) => dates(14).flatMap((date) => rankPlates({ date, slot: "meal-3",
      occasion: "dinner", target: FOUR_SLOTS[3].target, foods: cFoods, evidence: ctrl.evidence, open: ranking }).plates);
    const { plateOk, ...without } = ctrl.ranking;
    expect([plateOk !== undefined, rank(without).filter((p) => mixed(p.rows)).length > 0]).toEqual([true, true]);
    const kept = rank(ctrl.ranking);
    expect([kept.filter((p) => mixed(p.rows)).map((p) => p.name), kept.length > 0]).toEqual([[], true]);
  });
  it("blocks withheld/unlisted foods over 365 dates and emits reason chips only on open layouts", () => {
    const base = wireOpen(), top = topUniverseId(base, 30), withheld = wireOpen({ withhold: [universeIdOf(top)!] });
    expect(Object.keys(withheld.foods)).not.toContain(top);
    const name = base.foods[top].name;
    for (const d of dates(365)) {
      expect([d, layoutDay(d, withheld).meals.some(({ meal }) => meal.components.some((p) => p.name === name))])
        .toEqual([d, false]);
    }
    const snap = overTheWire(openSnapshot({ favored: [CHICKEN] }));
    const stranger = ownFood("55555555-5555-4555-8555-555555555555", "Venison, roasted", "protein", [30, 0, 3]);
    const noRef: Food = { ...ownFood("66666666-6666-4666-8666-666666666666", "Bison, roasted", "protein", [28, 0, 2.4]).food };
    const local = { ...device([CHICKEN, stranger]).foods, [noRef.id]: noRef };
    const ownOpen = openWorldInputs(snap, local, device([CHICKEN, stranger]).refs);
    expect([CHICKEN.food.id in ownOpen.foods, stranger.food.id in ownOpen.foods, noRef.id in ownOpen.foods])
      .toEqual([true, false, false]);
    for (const d of dates(365)) {
      const names = layoutDay(d, ownOpen, local).meals.flatMap(({ meal }) => meal.components.map((p) => p.name));
      expect([d, names.includes(stranger.food.name) || names.includes(noRef.name)]).toEqual([d, false]);
    }
    const badU = clone(openSnapshot({ favored: [CHICKEN] }));
    const listed = Object.values(badU.foods).find((f) => f.universeId !== null)!.universeId;
    badU.admittedUniverseIds = badU.admittedUniverseIds.filter((id) => id !== listed);
    expect([parseMealSnapshotV3(badU), parseMealSnapshotV3({ ...clone(openSnapshot({ favored: [CHICKEN] })), admittedRefIds: [] })])
      .toEqual([null, null]);
    const item = ITEMS.find((row) => row.entry.id === "chicken-breast-roasted")!;
    const chipsOpen = wireOpen({ taste: { m: 20, identities: [{ key: "u:chicken-breast-roasted", name: item.food.name,
      h: 3.5, q: 0, days180: 6, episodes: 6, lastOn: "2026-10-05", provenance: { match: "universe", estimated: false,
        sources: { log: 6, recipe: 0, tick: 0, mixed_dish: 0 }, collapsed: 0,
        choices: { swap_pick: 0, plan_add: 0, shopping_manual: 0 } } }] } });
    expect(chipsOpen.chips["universe:chicken-breast-roasted"]).toEqual(["eaten_often"]);
    const ch = dates(14).flatMap((d) => layoutDay(d, chipsOpen).meals)
      .filter(({ meal }) => meal.components.some((p) => p.name === item.food.name));
    expect([ch.length > 0, ch.every(({ meal }) => JSON.stringify(meal.reasons) === '["eaten_often"]'),
      REASON_CHIP_COPY.eaten_often, REASON_CHIP_COPY.on_list]).toEqual([true, true, "You eat this often", "Favorite"]);
    for (const { meal } of planMealsForDay("2026-10-06", FOUR_SLOTS, device([CHICKEN, YOGURT, TOFU]).foods).meals) {
      expect("reasons" in meal).toBe(false);
    }
  });
});
