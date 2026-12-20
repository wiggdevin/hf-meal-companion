/** Phase 19 §5–§7: balance predicate, intake rules, missed slots, classifier, panel and copy. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { TargetProfile } from "@/lib/api-types";
import { projectPanelSlots } from "@/lib/plan/panel-slots";
import { withAcceptedRecipeSelections } from "@/lib/recipes/accepted-overlay";
import { resolveDay } from "@/lib/resolve";
import { isoDaysBefore } from "@/lib/settings/date";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { targetDayFor, targetRevisionFromProfile } from "@/lib/targets/revision";
import { clearMeal } from "@/lib/today/meal-actions";
import type { ResolvedDay, SlotId, StoredDay, Store } from "@/lib/types";
import { account, at, build, DATE, eatenAt, entry, item, saved, slotOf } from "./__fixtures__/days";
import { balanceOf, dayBalance, panelNow, toleranceFor, type DayBalance } from "./balance";
import { classifyDay } from "./classify";
import { copyFor } from "./copy";
import { clockToMinutes, dayHasActivity, isMissedSlot, MISSED_GRACE_MINUTES } from "./missed";
import {
  buildRebalancePanel, toneFor, type RebalancePanel, type RebalancePanelCard as PCard, type RebalancePanelNumbers as PNums,
} from "./panel";

type DayPatch = Omit<StoredDay, "date">;
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
const sources = readdirSync(__dirname).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((file) => ({ file, code: strip(readFileSync(path.join(__dirname, file), "utf8")) }));
const src = (n: string) => {
  const f = sources.find((s) => s.file === n);
  if (!f) throw new Error(`source scan: ${n} not found in ${__dirname}`);
  return f.code;
};
const KCAL = String.raw`(kcal|Kcal|recorded|planned|left|consumed)`;
const TARGET = String.raw`(target|Target|\bT\b|toleranceFor|tolerance)`;
const compareRe = new RegExp(`${KCAL}[^;\\n]*[<>]=?[^;\\n]*${TARGET}|${TARGET}[^;\\n]*[<>]=?[^;\\n]*${KCAL}`);
const names = (slots: readonly { slot: string }[]) => slots.map((s) => s.slot);
const run = (stored: DayPatch, now = at("12:00"), store: Store = account(), date = DATE) => {
  store.days[date] = { date, ...stored };
  const { day, slots } = build(store, date);
  const balance = dayBalance(day, slots, now);
  const state = classifyDay(date, now.date, balance);
  return { day, slots, balance, state, panel: buildRebalancePanel(state, balance, day) };
};
const pText = (p: RebalancePanel) =>
  p.show ? [copyFor(p.copyKey, p.numbers, p.cards).headline, ...copyFor(p.copyKey, p.numbers, p.cards).sub].join(" ") : "";
const plan = (dinner: number, time = "18:30"): DayPatch => ({
  eaten: eatenAt("meal-1"),
  itemOverrides: { "meal-1": saved(500, "Oats"), "meal-2": saved(600, "Lunch"), "meal-3": saved(dinner, "Dinner", { time }) },
});
const hand: DayBalance = {
  targetKcal: 2000, missed: [], remaining: [], eatingEndMinutes: 1290, windowMinutes: 600, left: 2000, planned: 0,
  intake: { recordedKcal: 0, status: "complete", estimatedSlots: 0, unknownSlots: 0, unknownItems: 0, unknownEntries: 0, partial: false },
};
const bfast = { eaten: eatenAt("meal-1"), itemOverrides: { "meal-1": saved(500, "Oats") } };
const NUM: PNums = {
  targetKcal: 2000, recordedKcal: 0, leftKcal: null, plannedKcal: null, proteinTargetG: null, proteinConsumedG: null,
  intake: { status: "incomplete", estimatedSlots: 0, unknownSlots: 0, unknownItems: 0, unknownEntries: 0, partial: false },
};
const card = (slot: string, status: "missed" | "remaining", label = "Lunch"): PCard =>
  ({ slot: slot as PCard["slot"], label, time: "12:30", kcal: 600, status, highlight: false });
const allEaten = {
  eaten: { ...eatenAt("meal-1"), ...eatenAt("meal-2"), ...eatenAt("meal-3") },
  itemOverrides: { "meal-1": saved(600, "A"), "meal-2": saved(700, "B"), "meal-3": saved(700, "C") },
};
const bare = { ...item({ reported: 100 }), snapshot: undefined } as unknown as ReturnType<typeof item>;
const miss = (s: Parameters<typeof isMissedSlot>[0], d: Parameters<typeof isMissedSlot>[1], c: string, g?: number) =>
  isMissedSlot(s, d, at(c), g);
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const mo = (a: unknown, b: object) => expect(a).toMatchObject(b);

describe("Predicate & source scans", () => {
  it.each([[1200, 100], [2000, 100], [3000, 150]])("T %i has tolerance %i", (T, tol) => eq(
    [toleranceFor(T), balanceOf(T, T), balanceOf(T + tol, T), balanceOf(T + tol - 1, T), balanceOf(T + tol + 1, T),
      balanceOf(T - tol, T), balanceOf(T - tol + 1, T), balanceOf(T - tol - 1, T)],
    [tol, "within", "within", "within", "over", "within", "within", "under"]));
  it.each<[string, () => void]>([
    ["no kcal/target compare outside balance.ts", () => {
      for (const req of ["balance.ts", "classify.ts", "intake.ts", "missed.ts"]) src(req);
      for (const { file, code } of sources) if (file !== "balance.ts") {
        const lines = code.split("\n").filter((t) => compareRe.test(t.replace(/=>/g, " arrow ")));
        eq({ file, lines, tol: /toleranceFor|BALANCE_TOLERANCE/.test(code) }, { file, lines: [], tol: false });
      }
    }],
    ["classify.ts imports balanceOf", () => eq(
      /import\s*{[^}]*\bbalanceOf\b[^}]*}\s*from\s*"\.\/balance"/.test(src("classify.ts")), true)],
    ["panel.ts type-imports classify and panel-client.ts imports both", () => eq([
      /import\s+type\s*{[^}]*\b(PanelState|PanelStateName)\b[^}]*}\s*from\s*"\.\/classify"/.test(src("panel.ts")),
      /import\s*{[^}]*\bclassifyDay\b[^}]*}\s*from\s*"\.\/classify"/.test(src("panel-client.ts")),
      /import\s*{[^}]*\bdayBalance\b[^}]*}\s*from\s*"\.\/balance"/.test(src("panel-client.ts")),
    ], [true, true, true])],
    ["no kcal/target compare in panel.ts, copy.ts or panel-client.ts", () => {
      for (const f of ["panel.ts", "copy.ts", "panel-client.ts"]) {
        eq({ f, lines: src(f).split("\n").filter((l) => compareRe.test(l.replace(/=>/g, " arrow "))) }, { f, lines: [] });
      }
    }],
    ["intake uses only itemKcal/eatenEnergyBasis (source scan)", () => {
      const intake = src("intake.ts");
      eq([/itemKcal\(/.test(intake), /eatenEnergyBasis/.test(intake), intake.match(/macros\.kcal/g)], [true, true, null]);
      for (const { file, code } of sources) {
        const pat = file === "panel.ts" ? /entryMacros|snapshotMacros|consumed\.kcal/g
          : /entryMacros|snapshotMacros|consumed\.kcal|consumed\.protein/g;
        eq({ file, found: code.match(pat) }, { file, found: null });
      }
    }],
    ["never reads day.consumed.kcal in panel.ts or copy.ts", () => {
      for (const f of ["panel.ts", "copy.ts"]) eq({ f, found: src(f).match(/consumed\.kcal/g) }, { f, found: null });
    }],
  ])("%s", (_n, fn) => fn());
});
describe("Energy, estimates, rituals, legacy, day numbers & missed", () => {
  it.each<[string, () => void]>([
    ["adds reported + calculated", () => {
      const r = run({ extras: [entry("a", [item({ reported: 320 }, "r"), item({ calculated: 180 }, "c")])] });
      eq([r.balance.intake, r.day.consumed.kcal], [expect.objectContaining({ recordedKcal: 500, status: "complete" }), 500]);
    }],
    ["prefers reported incl. zero", () => mo(
      run({ extras: [entry("a", [item({ reported: 0, calculated: 90 })])] }).balance.intake,
      { recordedKcal: 0, unknownItems: 0, status: "complete" })],
    ["no snapshot is unknown", () => mo(run({ extras: [entry("a", [bare])] }).balance.intake,
      { unknownItems: 1, status: "incomplete" })],
    ["frozen share never recorded", () => {
      const r = run({ eaten: eatenAt("meal-3") }, at("20:00"), account(1800));
      expect(slotOf(r.slots, "meal-3").macros.kcal).toBeCloseTo(600, 5);
      eq([slotOf(r.slots, "meal-3").eatenEnergyBasis, r.balance.left, r.balance.planned], ["estimate", null, null]);
      mo(r.balance.intake, { recordedKcal: 0, status: "estimated", estimatedSlots: 1 });
    }],
    ["slot log counts once as record", () => {
      const r = run({ eaten: eatenAt("meal-3"), extras: [entry("dinner", [item({ reported: 700 })], "meal-3")] },
        at("20:00"), account(1800));
      eq([slotOf(r.slots, "meal-3").eatenEnergyBasis, r.balance.intake.recordedKcal], ["log", r.day.consumed.kcal]);
      mo(r.balance.intake, { recordedKcal: 700, status: "complete" });
    }],
    ["date-rotated ritual records nothing", () => {
      const r = run({ eaten: { coffee: `${DATE}T07:00:00Z` } });
      expect(slotOf(r.slots, "coffee").macros.kcal).toBeGreaterThan(0);
      expect(r.day.consumed.kcal).toBeGreaterThan(0);
      eq([r.balance.left, r.balance.planned], [null, null]);
      mo(r.balance.intake, { recordedKcal: 0, unknownSlots: 1, status: "incomplete" });
    }],
    ["ritual log counts once", () => {
      const r = run({ eaten: { coffee: `${DATE}T07:00:00Z` }, extras: [entry("latte", [item({ reported: 125 })], "coffee")] });
      eq([slotOf(r.slots, "coffee").eatenEnergyBasis, r.day.consumed.kcal], ["log", 125]);
      mo(r.balance.intake, { recordedKcal: 125, status: "complete" });
    }],
    ["saved swap id with log keeps equality", () => {
      const r = run({ eaten: { coffee: `${DATE}T07:00:00Z` }, swaps: { coffee: "coffee--latte" },
        extras: [entry("latte", [item({ reported: 100 })], "coffee")] });
      eq([slotOf(r.slots, "coffee").macros.kcal, slotOf(r.slots, "coffee").eatenEnergyBasis, r.day.consumed.kcal], [0, "log", 100]);
      mo(r.balance.intake, { recordedKcal: r.day.consumed.kcal, status: "complete" });
    }],
    ["legacy macros.kcal ignored", () => {
      const r = run({ extras: [entry("a", [{ ...item({ legacyKcal: 800 }, "legacy"), snapshot: {} }, item({ reported: 200 }, "real")])] });
      expect(r.day.consumed.kcal).toBeGreaterThan(200);
      eq(r.balance.left, null);
      mo(r.balance.intake, { recordedKcal: 200, unknownItems: 1, status: "incomplete" });
    }],
    ["entry with undefined or empty items is unknown", () => {
      for (const items of [undefined, []]) {
        const r = run({ extras: [entry("a", items, undefined, { macros: { kcal: 800, protein: 40, carbs: 90, fat: 30 } })] });
        eq([r.day.consumed.kcal, r.balance.intake], [800, expect.objectContaining({
          recordedKcal: 0, unknownEntries: 1, status: "incomplete" })]);
      }
    }],
    ["reconcile placeholder {} is unknown", () => mo(run({ extras: [entry("a", [{ ...item(), snapshot: {} }])] }).balance.intake,
      { unknownItems: 1, status: "incomplete" })],
    ["partial recipe is incomplete", () => {
      const r = run({ extras: [entry("r", [item({ reported: 200 })], "meal-1", { nutritionPartial: true })] });
      eq(r.balance.planned, null); mo(r.balance.intake, { recordedKcal: 200, partial: true, status: "incomplete" });
    }],
    ["dayBalance excludes eaten, cleared, deleted", () => {
      const ov = { "meal-1": saved(500, "Oats"), "meal-2": clearMeal(undefined, null),
        "meal-3": { ...saved(300, "Snack plate"), removed: true }, "meal-4": saved(650, "Dinner") };
      const r = run({ eaten: eatenAt("meal-1"), itemOverrides: ov }, at("16:00"), account(2000, 4));
      eq([names(r.day.slots), names(r.balance.missed), names(r.balance.remaining), r.balance.left, r.balance.planned],
        [["meal-1", "meal-2", "meal-4"], [], ["meal-4"], 1500, 1150]);
      mo(r.balance.intake, { recordedKcal: r.day.consumed.kcal, status: "complete" });
    }],
    ["dayBalance leaves missed out of planned", () => {
      const r = run(plan(700), at("14:00"));
      eq([names(r.balance.missed), names(r.balance.remaining), r.balance.planned, r.balance.intake.recordedKcal],
        [["meal-2"], ["meal-3"], 1200, r.day.consumed.kcal]);
    }],
    ["dayBalance keeps uneaten logged meal remaining", () => {
      const r = run({ ...bfast, itemOverrides: { ...bfast.itemOverrides, "meal-2": saved(600, "Lunch") },
        extras: [entry("side", [item({ reported: 150 })], "meal-2")] }, at("15:30"));
      eq([names(r.balance.missed), names(r.balance.remaining), r.balance.planned, r.balance.intake.recordedKcal],
        [[], ["meal-2", "meal-3"], 1250, r.day.consumed.kcal]);
    }],
    ["dayBalance drops slot whose log is its record", () => {
      const r = run({ ...bfast, extras: [entry("lunch", [item({ reported: 650 })], "meal-2")] }, at("15:30"));
      eq([slotOf(r.slots, "meal-2").meal, names(r.balance.missed), names(r.balance.remaining), r.balance.planned],
        [null, [], ["meal-3"], 1150]);
    }],
    ["no target gives null left and sets eating end/window", () => {
      const r = run({ itemOverrides: { "meal-3": saved(700, "Late", { time: "22:15" }) } }, at("21:00"), account(null));
      mo(r.balance, { targetKcal: null, left: null, planned: 700, eatingEndMinutes: 1335, windowMinutes: 75 });
      const early = run({}, at("09:00")).balance;
      eq([r.balance.intake.status, early.eatingEndMinutes, early.windowMinutes], ["complete", 1290, 750]);
    }],
    ["uses revision in force on day, never future-dated", () => {
      const row = (effective_from: string, rev: number, kcal: number): TargetProfile => ({
        id: `00000000-0000-4000-8000-00000000000${rev}`, user_id: "00000000-0000-4000-8000-000000000010",
        effective_from, rev, kcal_train: kcal, kcal_rest: kcal, authored_by: "user", mode: "grams",
        protein_g: 120, fat_g: 70, carb_g: 200, protein_pct: null, fat_pct: null, carb_pct: null,
        kcal_min: 1200, protein_g_min: 100, fat_g_min: 40, carb_g_min: 0, goal_rate_bp_week: 0, max_weekly_kcal_step: 150,
        notes: null, target_source: "derived", training_macros: { kcal, protein: 120, carbs: 200, fat: 70 },
        rest_macros: { kcal, protein: 120, carbs: 200, fat: 70 }, pin_training_kcal: null, pin_rest_kcal: null,
        pin_protein_g: null, input_weight_kg: 60, input_weight_source: "weigh-in", input_training_weekdays: [],
        input_activity_level: "moderate", input_goal: "recomp", formula_name: "profile-energy-v1",
      });
      const [old, next] = [targetRevisionFromProfile(row("2026-10-01", 1, 2000))!, targetRevisionFromProfile(row("2026-10-08", 2, 2400))!];
      const store = account();
      store.settings = { ...store.settings, activeTargetProfile: old, targetHistory: [old, next], targetHistorySince: old.effectiveFrom };
      const on = (d: string) => dayBalance(build(store, d).day, build(store, d).slots, { date: d, minutes: 600 }).targetKcal;
      eq([on("2026-10-07"), on("2026-10-08"), on("2026-10-09"), run({}, at("09:00"), account(null)).balance.targetKcal],
        [2000, 2400, 2400, null]);
    }],
    ["panelNow uses local day and clock", () => eq([panelNow(new Date(2026, 9, 6, 23, 45)), panelNow(new Date(2026, 9, 7, 0, 10))],
      [{ date: "2026-10-06", minutes: 1425 }, { date: "2026-10-07", minutes: 10 }])],
    ["isMissedSlot: +90 not +89, grace=0", () => {
      const { day, slots } = run(bfast); const l = slotOf(slots, "meal-2");
      eq([l.time, MISSED_GRACE_MINUTES, miss(l, day, "13:59"), miss(l, day, "14:00"), miss(l, day, "12:31", 0)],
        ["12:30", 90, false, true, true]);
    }],
    ["isMissedSlot: never on inactive day", () => {
      const { day, slots } = run({ itemOverrides: { "meal-1": saved(500) } });
      eq([dayHasActivity(day), slots.some((s) => miss(s, day, "23:59"))], [false, false]);
    }],
    ["isMissedSlot: after eaten slot or logged entry", () => {
      const [e, s] = [run(bfast), run({ extras: [entry("snack", [item({ reported: 150 })], "snack")] })];
      eq([miss(slotOf(e.slots, "meal-2"), e.day, "15:00"), miss(slotOf(s.slots, "meal-1"), s.day, "10:00")], [true, true]);
    }],
    ["isMissedSlot: floorDay, gut, weightLb count as activity", () => {
      for (const st of [{ floorDay: true }, { gut: "good" as const }, { weightLb: 150 }]) {
        const { day, slots } = run(st); eq([dayHasActivity(day), miss(slotOf(slots, "meal-1"), day, "10:00")], [true, true]);
      }
    }],
    ["isMissedSlot: past active day misses uneaten/uncleared without log", () => {
      const past = "2026-10-05";
      const r = run({ ...bfast, itemOverrides: { ...bfast.itemOverrides, "meal-3": clearMeal(undefined, null) },
        extras: [entry("lunch", [item({ reported: 400 })], "meal-2")] }, at("07:00"), account(), past);
      const open = run(bfast, at("07:00"), account(), past);
      eq([r.slots.map((s) => [s.slot, miss(s, r.day, "07:00")]),
        open.slots.filter((s) => miss(s, open.day, "07:00")).map((s) => s.slot)],
      [[["meal-1", false], ["meal-2", false], ["meal-3", false]], ["meal-2", "meal-3"]]);
    }],
    ["isMissedSlot: never on future date", () => {
      const { day, slots } = run(bfast, at("23:59"), account(), "2026-10-07");
      eq(slots.some((s) => miss(s, day, "23:59")), false);
    }],
    ["isMissedSlot: empty eligible, Clear never missed", () => {
      const ov = { "meal-3": saved(600), "meal-1": clearMeal(undefined, null) };
      const { day, slots } = run({ eaten: eatenAt("meal-3"), itemOverrides: ov });
      const [c, e] = [slotOf(slots, "meal-1"), slotOf(slots, "meal-2")];
      eq([c.meal, e.meal, miss(c, day, "23:00"), miss(e, day, "23:00")], [null, null, false, true]);
    }],
    ["clockToMinutes reads minutes after midnight", () => eq([clockToMinutes("00:00"), clockToMinutes("21:30")], [0, 1290])],
  ])("%s", (_n, fn) => fn());
});
describe("classifyDay, buildRebalancePanel, toneFor & copyFor", () => {
  it.each<[string, () => void]>([
    ["unknown energy is incomplete_intake", () => {
      const { balance, state } = run({ extras: [entry("shake", [item()])] });
      eq([state.state, balance.left, balance.planned], ["incomplete_intake", null, null]);
      mo(balance.intake, { recordedKcal: 0, unknownItems: 1, status: "incomplete" });
    }],
    ["empty snapshot placeholder is incomplete_intake", () => {
      const { balance, state } = run({ extras: [entry("p", [{ ...item(), snapshot: {} }])] });
      eq([balance.intake.unknownItems, state.state], [1, "incomplete_intake"]);
    }],
    ["partial recipe is incomplete_intake", () => {
      const { balance, state } = run({ extras: [entry("r", [item({ reported: 200 })], "meal-1", { nutritionPartial: true })] });
      eq([state.state, balance.left, balance.planned], ["incomplete_intake", null, null]);
      mo(balance.intake, { status: "incomplete", partial: true, recordedKcal: 200 });
    }],
    ["incomplete_intake highlights missed & estimated", () => {
      const est = run({ eaten: { ...eatenAt("meal-1"), ...eatenAt("meal-2"), ...eatenAt("meal-3") } }, at("21:45"));
      eq([run({ extras: [entry("shake", [item()], "snack")] }, at("14:00")).state,
        est.balance.intake.status, est.balance.remaining, est.state],
      [{ state: "incomplete_intake", highlights: ["meal-1", "meal-2"] }, "estimated", [], { state: "incomplete_intake", highlights: [] }]);
    }],
    ["accepted recipe is remaining 700 kcal card", () => {
      const sel: AcceptedRecipeSelection = {
        id: "selection", localDate: DATE, slotId: "meal-3", recipeId: "recipe", recipeRevisionId: "revision",
        recipeName: "Stew", servingFraction: 1, ingredientSnapshot: [], exactFitAvailable: false, approximateFitAvailable: true,
        evidenceIssues: [], planRevision: 1,
        nutritionSnapshot: Object.fromEntries(Object.entries({ kcal: 700, protein: 40, carbs: 70, fat: 25 })
          .map(([k, value]) => [k, { value, status: "estimated", sourceRevisionId: null }])),
      };
      const store = account(); store.days[DATE] = { date: DATE, ...bfast };
      const { day, slots } = build(withAcceptedRecipeSelections(store, [sel]));
      const bal = dayBalance(day, slots, at("13:00")); const stew = bal.remaining.find((s) => s.slot === "meal-3");
      eq([stew?.meal?.name, stew?.macros.kcal, bal.planned, classifyDay(DATE, DATE, bal).state], ["Stew", 700, 1200, "under"]);
    }],
    ["hides yesterday without target and tomorrow with one", () => {
      const now = new Date(2026, 9, 6, 23, 50); const today = targetDayFor(now); const yDay = isoDaysBefore(today, 1);
      const [y, t] = [build(account(null), yDay), build(account(), "2026-10-07")];
      eq([today, classifyDay(yDay, today, dayBalance(y.day, y.slots, panelNow(now))).state, classifyDay(yDay, today, null).state,
        classifyDay("2026-10-07", today, dayBalance(t.day, t.slots, panelNow(now)))],
      ["2026-10-06", "hidden", "hidden", { state: "hidden", highlights: [] }]);
    }],
    ["uses device local date near midnight", () => {
      const d = panelNow(new Date(2026, 9, 6, 23, 50)).date;
      eq([d, classifyDay("2026-10-06", d, null).state, classifyDay("2026-10-07", d, null).state],
        ["2026-10-06", "no_target", "hidden"]);
    }],
    ["no_target with no revision or balance", () => eq([run({}, at("12:00"), account(null)).state, classifyDay(DATE, DATE, null)],
      [{ state: "no_target", highlights: [] }, { state: "no_target", highlights: [] }])],
    ["spent at T 1800, 2000 recorded, all eaten", () => {
      for (const clock of ["12:00", "21:45"]) {
        const r = run(allEaten, at(clock), account(1800));
        eq([r.balance.intake, r.state], [expect.objectContaining({ recordedKcal: 2000, status: "complete" }),
          { state: "spent", highlights: [] }]);
      }
    }],
    ["spent at T+tol+1 highlighting remaining, not at T+tol", () => {
      eq(run({ eaten: eatenAt("meal-1"), itemOverrides: { "meal-1": saved(2101, "Feast"), "meal-3": saved(400, "Dinner") } },
        at("10:00")).state, { state: "spent", highlights: ["meal-2", "meal-3"] });
      expect(run({ eaten: eatenAt("meal-1"), itemOverrides: { "meal-1": saved(2100, "Feast") } }, at("10:00")).state.state)
        .not.toBe("spent");
    }],
    ["no_action with no cards and intake within", () => eq(run(allEaten, at("19:00")).state, { state: "no_action", highlights: [] })],
    ["no_action once under 30 min remain", () => {
      const [a30, a29] = [run(plan(1400, "22:00"), at("21:30")), run(plan(1400, "22:00"), at("21:31"))];
      eq([a30.balance.windowMinutes, a29.balance.windowMinutes, a29.state], [30, 29, { state: "no_action", highlights: [] }]);
      expect(a30.state.state).not.toBe("no_action");
    }],
    ["over at T+tol+1; on_track at T+tol", () => {
      const [over, edge] = [run(plan(1601), at("14:00")), run(plan(1600), at("14:00"))];
      eq([over.balance.planned, over.state, edge.balance.planned, edge.state],
        [2101, { state: "over", highlights: ["meal-3"] }, 2100, { state: "on_track", highlights: ["meal-2"] }]);
    }],
    ["under at T-tol-1 missed first; on_track at T-tol", () => {
      const [u, edge] = [run(plan(1399), at("14:00")), run(plan(1400), at("14:00"))];
      eq([u.balance.planned, u.state, edge.state],
        [1899, { state: "under", highlights: ["meal-2", "meal-3"] }, { state: "on_track", highlights: ["meal-2"] }]);
    }],
    ["on_track with nothing missed highlights nothing", () => eq([run(plan(900), at("13:00")).balance.planned,
      run(plan(900), at("13:00")).state], [2000, { state: "on_track", highlights: [] }])],
    ["reads day as a whole (hand-built balance)", () => eq(classifyDay(DATE, DATE, hand).state, "no_action")],
    ["toneFor nudges for under, over, spent only", () => eq([
      ...(["under", "over", "spent"] as const).map(toneFor),
      ...(["no_target", "incomplete_intake", "on_track", "no_action"] as const).map(toneFor),
    ], ["nudge", "nudge", "nudge", "quiet", "quiet", "quiet", "quiet"])],
    ["panel hidden", () => eq(buildRebalancePanel({ state: "hidden", highlights: [] }, null, null), { show: false })],
    ["panel no_target with no balance", () => {
      const p = buildRebalancePanel({ state: "no_target", highlights: [] }, null, null);
      mo(p, { show: true, state: "no_target", tone: "quiet", copyKey: "no_target" });
      if (p.show) eq([p.cards, p.numbers], [[], expect.objectContaining({
        targetKcal: null, recordedKcal: 0, leftKcal: null, plannedKcal: null, proteinTargetG: null, proteinConsumedG: null })]);
    }],
    ["panel builds missed then remaining with highlights", () => {
      const { panel: p } = run(plan(700), at("14:00")); eq(p.show, true);
      if (p.show) eq([p.state, p.cards.map((c) => [c.slot, c.status, c.highlight]), p.cards.find((c) => c.slot === "meal-2")?.kcal],
        ["under", [["meal-2", "missed", true], ["meal-3", "remaining", true]], 600]);
    }],
    ["panel gates left/planned/proteinConsumedG on complete intake", () => {
      const ok = run({ itemOverrides: { "meal-3": saved(700, "Late", { time: "22:15" }) } }, at("09:00")).panel;
      const inc = run({ extras: [entry("shake", [item()])] }).panel; eq(ok.show && inc.show, true);
      if (ok.show) eq([ok.numbers.leftKcal, ok.numbers.plannedKcal, ok.numbers.proteinConsumedG].every((v) => v !== null), true);
      if (inc.show) eq([inc.numbers.leftKcal, inc.numbers.plannedKcal, inc.numbers.proteinConsumedG], [null, null, null]);
    }],
    ["panel carries Clear vs empty", () => {
      const { panel: p } = run({ eaten: eatenAt("meal-3"), itemOverrides: { "meal-3": saved(600), "meal-1": clearMeal(undefined, null) } },
        at("23:00")); eq(p.show, true);
      if (p.show) eq([p.cards.some((c) => c.slot === "meal-1"), p.cards.some((c) => c.slot === "meal-2")], [false, true]);
    }],
    ["panel matches hand-built balance", () => mo(buildRebalancePanel(classifyDay(DATE, DATE, hand), hand, null),
      { show: true, state: "no_action" })],
  ])("%s", (_n, fn) => fn());
  it.each<[string, DayPatch, string, Store | undefined, string[], string[]]>([
    ["unknown energy", { extras: [entry("shake", [item()])] }, "12:00", undefined,
      ["Intake is not fully known"], ["kcal left", "at least"]],
    ["empty snapshot", { extras: [entry("p", [{ ...item(), snapshot: {} }])] }, "12:00", undefined,
      ["1 logged food has no calorie value"], []],
    ["partial recipe", { extras: [entry("r", [item({ reported: 200 })], "meal-1", { nutritionPartial: true })] }, "12:00", undefined,
      ["At least 200 kcal accounted for", "A recipe is only partly measured"], ["kcal left"]],
    ["frozen estimate", { eaten: eatenAt("meal-3") }, "20:00", account(1800),
      ["1 eaten meal is an estimate"], ["600 kcal eaten", "at least 600"]],
    ["legacy fallback", { extras: [entry("a", [{ ...item({ legacyKcal: 800 }, "legacy"), snapshot: {} },
      item({ reported: 200 }, "real")])] }, "12:00", undefined, ["At least 200 kcal accounted for"], ["800"]],
  ])("incomplete_intake hides left/planned: %s", (_n, stored, clock, store, inc, exc) => {
    const { panel: p } = run(stored, at(clock), store); eq(p.show, true); if (!p.show) return;
    eq([p.state, p.numbers.leftKcal, p.numbers.plannedKcal], ["incomplete_intake", null, null]);
    const body = pText(p); for (const s of inc) expect(body).toContain(s); for (const s of exc) expect(body).not.toContain(s);
  });
  it.each<[string, Parameters<typeof copyFor>[0], Partial<PNums>, PCard[], { headline: string; sub: string[] }]>([
    ["no_target", "no_target", {}, [], { headline: "Set up your targets", sub: [] }],
    ["incomplete_intake singular", "incomplete_intake", { recordedKcal: 300,
      intake: { status: "incomplete", estimatedSlots: 1, unknownSlots: 1, unknownItems: 1, unknownEntries: 0, partial: true } }, [],
    { headline: "Intake is not fully known", sub: ["At least 300 kcal accounted for", "1 eaten meal is an estimate",
      "1 eaten meal has no calorie record", "1 logged food has no calorie value", "A recipe is only partly measured"] }],
    ["incomplete_intake plural", "incomplete_intake", {
      intake: { status: "incomplete", estimatedSlots: 2, unknownSlots: 2, unknownItems: 1, unknownEntries: 1, partial: false } }, [],
    { headline: "Intake is not fully known", sub: ["2 eaten meals are an estimate", "2 eaten meals have no calorie record",
      "2 logged foods have no calorie value"] }],
    ["incomplete_intake empty", "incomplete_intake", {}, [], { headline: "Intake is not fully known", sub: [] }],
    ["on_track", "on_track", { leftKcal: 400, intake: { ...NUM.intake, status: "complete" } }, [],
      { headline: "On track", sub: ["400 kcal left"] }],
    ["over", "over", { plannedKcal: 2250 }, [], { headline: "Your plan comes to 250 kcal over",
      sub: ["You can open a meal below to clear or change it"] }],
    ["spent", "spent", { recordedKcal: 2140 }, [], { headline: "140 kcal past today's target", sub: ["Tomorrow starts fresh"] }],
    ["no_action", "no_action", {}, [], { headline: "Nothing left to change today", sub: ["Tomorrow starts fresh"] }],
  ])("copyFor %s", (_n, state, patch, cards, exp) => eq(copyFor(state, { ...NUM, ...patch }, cards), exp));
  it("copyFor under names missed card when present", () => eq([
    copyFor("under", { ...NUM, leftKcal: 300 }, [card("meal-2", "missed"), card("meal-3", "remaining", "Dinner")]),
    copyFor("under", { ...NUM, leftKcal: 300 }, [card("meal-3", "remaining", "Dinner")]),
  ], [{ headline: "300 kcal left today", sub: ["Lunch went by"] }, { headline: "300 kcal left today", sub: [] }]));
  it("copyFor never says fix or make up for (R11)", () => {
    for (const s of ["no_target", "incomplete_intake", "on_track", "under", "over", "spent", "no_action"] as const) {
      const c = copyFor(s, { ...NUM, leftKcal: 100, plannedKcal: 2100, recordedKcal: 2100 }, [card("meal-2", "missed")]);
      expect(`${c.headline} ${c.sub.join(" ")}`.toLowerCase()).not.toMatch(/\bfix\b|make up for/);
    }
  });
  it("latency budget: keeps p95 within 5 ms over 10,000 generated days", () => {
    const DAYS = 10_000; const MEALS: SlotId[] = ["meal-1", "meal-2", "meal-3", "meal-4", "meal-5"];
    let seed = 19; const next = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 0x1_0000_0000; };
    const days: { day: ResolvedDay; stored: StoredDay }[] = [];
    for (let i = 0; i < DAYS; i += 1) {
      const store = account(1400 + Math.floor(next() * 1800), 3 + Math.floor(next() * 3));
      const stored: StoredDay = { date: DATE, eaten: {}, itemOverrides: {}, extras: [] };
      for (const slot of MEALS) {
        const roll = next(); if (roll < 0.25) stored.eaten![slot] = `${DATE}T09:00:00Z`;
        if (roll < 0.15 || (roll > 0.4 && roll < 0.7)) stored.itemOverrides![slot] = saved(200 + Math.floor(next() * 600));
        else if (roll > 0.9) stored.itemOverrides![slot] = { baseMealId: null, components: [], cleared: true };
        if (next() < 0.3) stored.extras!.push(entry(`${slot}-log`,
          [item(next() < 0.8 ? { reported: Math.floor(next() * 400) } : {})], next() < 0.5 ? slot : "snack"));
      }
      store.days[DATE] = stored; days.push({ day: resolveDay(store, DATE), stored });
    }
    const timings: number[] = []; let states = 0;
    for (const { day, stored } of days) {
      const t0 = performance.now(); const slots = projectPanelSlots(day, stored);
      if (classifyDay(DATE, DATE, dayBalance(day, slots, { date: DATE, minutes: Math.floor(next() * 1440) })).state !== "hidden") states++;
      timings.push(performance.now() - t0);
    }
    timings.sort((a, b) => a - b); const p95 = timings[Math.floor(DAYS * 0.95)];
    console.info(`rebalance p95 ${p95.toFixed(4)} ms, p50 ${timings[DAYS / 2].toFixed(4)} ms, max ${timings[DAYS - 1].toFixed(4)} ms`);
    eq([states, p95 <= 5], [DAYS, true]);
  });
});
