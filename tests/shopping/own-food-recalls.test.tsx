// @vitest-environment jsdom
/** FDA reports on what a person ate or saved: which products count, what the page says, and that a read report stays away. */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OwnFoodRecalls from "@/components/shopping/OwnFoodRecalls";
import { RECALL_INTRO } from "@/components/shopping/RecallReport";
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { readBoughtRows, readOwnFoodReports } from "@/lib/server/recall-alerts";
import type { OwnFoodReport } from "@/lib/shopping/recall-alerts";
import { loadOwnFoodReports, unseenReports } from "@/lib/shopping/recall-client";
import { recordingDb, uuid, type DbCall, type TableSpec } from "./_s3_routes";
import { clickBtn } from "./_s3_ui";

const NOW = new Date("2026-10-10T12:00:00Z"), [YOGURT, KEFIR, BREAD] = [uuid("a1"), uuid("a2"), uuid("a3")];
const recall = (n: number, gtin: string, report_date: string) => ({ recall_number: `F-000${n}-2026`, gtin14: [gtin], reason: "Listeria", classification: "Class I", status: "Ongoing", code_info: "Lot 1", report_date });
const tables = (over: Record<string, TableSpec> = {}): Record<string, TableSpec> => ({
  log_entries: [{ id: "e1", local_date: "2026-09-01", log_items: [{ food_ref_id: YOGURT }, { food_ref_id: BREAD }] }, { id: "e2", local_date: "2026-09-20", log_items: [{ food_ref_id: YOGURT }] }],
  favorites_foods: [{ food_ref_id: KEFIR }, { food_ref_id: YOGURT }], favorites_meals: [{ id: "m1", favorites_meal_items: [{ food_ref_id: BREAD }] }],
  food_refs: [[YOGURT, 7], [KEFIR, 8], [BREAD, 9]].map(([id, catalog_food_id]) => ({ id, kind: "catalog", catalog_food_id })),
  catalog_barcodes: [{ gtin14: "00036000291452", catalog_food_id: 7 }, { gtin14: "00012345678905", catalog_food_id: 8 }, { gtin14: "00694161259119", catalog_food_id: 9 }],
  food_recalls: [recall(1, "00036000291452", "2026-09-30"), recall(2, "00012345678905", "2026-10-05"), recall(3, "00036000291452", "2026-08-01")],
  catalog_food_revisions: [{ catalog_food_id: 7, description: "Whole milk yogurt", brand: "Kindred" }, { catalog_food_id: 8, description: "Kefir", brand: null }], ...over,
});

describe("the products that count as the person's own", () => {
  it("finds what was eaten and what was saved, with its brand and the last day, the newest report first", async () => {
    const calls: DbCall[] = [], found = await readOwnFoodReports(recordingDb(tables(), calls), "u1", NOW);
    expect(found.map((f) => [f.name, f.ateOn, f.alerts.map((a) => a.recallNumber)])).toEqual([["Kefir", null, ["F-0002-2026"]], ["Kindred · Whole milk yogurt", "2026-09-20", ["F-0001-2026", "F-0003-2026"]]]);
    for (const table of ["log_entries", "favorites_foods", "favorites_meals"]) expect(calls.filter((c) => c.table === table).map((c) => [c.method, ...c.args]))
      .toEqual(expect.arrayContaining([["eq", "user_id", "u1"], ["is", "deleted_at", null]]));
    expect(calls.find((c) => c.table === "log_entries" && c.method === "gte")?.args).toEqual(["local_date", "2026-07-12"]);
    // A Favored mark goes on every product of that name, so it does not say that the person had this one.
    expect(calls.some((c) => c.table === "user_food_prefs")).toBe(false);
  });
  it("counts the ingredients of a planned recipe that was ticked off, and not of one that was not", async () => {
    const recipe = (id: string, local_date: string, ref: string | null) => ({ id, local_date, slot_id: "meal-1", recipe_revision_id: "r1", ingredient_snapshot: [{ foodRefId: ref }] });
    const consumed = { baseMealId: "recipe:r1", title: "Bowl", components: [{ name: "Bowl", qty: 1, unit: "whole", role: "free", macros: { kcal: 1, protein: 1, carbs: 1, fat: 1 } }] };
    const ate = { eaten_at: "2026-10-01T12:00:00Z", changed_at: "2026-10-01T12:00:00Z", consumed };
    const calls: DbCall[] = [], found = await readOwnFoodReports(recordingDb(tables({ log_entries: [], favorites_foods: [], favorites_meals: [],
      plan_days: [{ local_date: "2026-10-01", eaten_slots: { "meal-1": ate } }, { local_date: "2026-10-02", eaten_slots: { "meal-1": { ...ate, consumed: { ...consumed, baseMealId: "recipe:other" } } } }, { local_date: "2026-10-03", eaten_slots: { "meal-1": { ...ate, eaten_at: null, consumed: undefined } } }],
      recipe_plan_selections: [recipe("s1", "2026-10-01", KEFIR), recipe("s0", "2026-10-01", null), recipe("s2", "2026-10-02", YOGURT), recipe("s3", "2026-10-03", YOGURT)] }), calls), "u1", NOW);
    expect(found.map((f) => [f.name, f.ateOn])).toEqual([["Kefir", "2026-10-01"]]);
    for (const table of ["plan_days", "recipe_plan_selections"]) expect(calls.filter((c) => c.table === table).map((c) => [c.method, ...c.args])).toEqual(expect.arrayContaining([["eq", "user_id", "u1"], ["gte", "local_date", "2026-07-12"]]));
  });
  it("still shows the report on a product that the food databases do not have any more", async () => {
    expect((await readOwnFoodReports(recordingDb(tables({ catalog_food_revisions: [{ catalog_food_id: 8, description: "Kefir", brand: null }] })), "u1", NOW)).map((f) => f.name)).toEqual(["Kefir", "A product without a name"]);
  });
  it("says nothing without a food, and fails when one of the reads does", async () => {
    expect(await readOwnFoodReports(recordingDb({}), "u1", NOW)).toEqual([]);
    for (const table of ["log_entries", "plan_days", "recipe_plan_selections", "favorites_foods", "favorites_meals", "food_refs", "catalog_barcodes", "food_recalls", "catalog_food_revisions"])
      await expect(readOwnFoodReports(recordingDb(tables({ [table]: new Error("down") })), "u1", NOW), table).rejects.toMatchObject({ status: 503, code: "recalls_unavailable" });
  });
  it("counts what is ticked on a list in the last two weeks as at home", async () => {
    const calls: DbCall[] = [];
    expect(await readBoughtRows(recordingDb({ shopping_lines: [{ id: "l1", identity: null }] }, calls), "u1", NOW)).toEqual([{ kind: "pantry", id: "l1", identity: null }]);
    expect(calls.map((c) => [c.method, ...c.args])).toEqual(expect.arrayContaining([["eq", "user_id", "u1"], ["eq", "checked", true], ["gte", "updated_at", "2026-09-25T00:00:00Z"]]));
  });
});

const alert = (id: string, recallNumber: string) => ({ kind: "food" as const, id, identityKey: `${id}||`, recallNumber, reason: "Listeria", classification: "Class I", status: "Ongoing", codeInfo: "Lot 1", reportDate: "2026-10-05", link: `https://api.fda.gov/food/enforcement.json?search=${recallNumber}` });
const own = (id: string, name: string, ateOn: string | null, ...numbers: string[]): OwnFoodReport => ({ id, name, ateOn, alerts: numbers.map((n) => alert(id, n)) });
const FOODS = [own(KEFIR, "Kefir", null, "F-2"), own(YOGURT, "Kindred · Yogurt", "2026-09-20", "F-1")];
let account: AccountHandle;
const mount = async (foods: OwnFoodReport[] | Error = FOODS, shown: string[] = [], onRead?: () => void) => {
  const view = render(<OwnFoodRecalls account={account} shown={new Set(shown)} onRead={onRead} load={async () => { if (foods instanceof Error) throw foods; return foods; }} />);
  await act(async () => { await Promise.resolve(); });
  return view.container.textContent;
};
beforeEach(() => { window.localStorage.clear(); unbindAccount(); account = bindAccount("u1"); });
afterEach(() => { cleanup(); unbindAccount(); vi.unstubAllGlobals(); });

describe("the reports on the shop page", () => {
  it("names each product, says when they had it, and opens the report", async () => {
    expect(await mount()).toContain("Recall reports name 2 products you had or saved.");
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["KefirYou saved it · Report of 5 OctRecall report", expect.stringMatching(/^Kindred · YogurtYou last had it on .*20.* · Report of 5 OctRecall report$/)]);
    clickBtn("Recall report for Kefir");
    expect([screen.getByText(RECALL_INTRO), screen.getByRole("link", { name: "FDA record F-2" }), /\bRecalled\b/i.test(document.body.textContent ?? "")]).toEqual([expect.anything(), expect.anything(), false]);
  });
  it("leaves out a product whose report is on the page already, and says nothing without one", async () => {
    expect(await mount(FOODS, [KEFIR])).toContain("A recall report names a product you had or saved."); cleanup();
    expect(await mount(FOODS, [KEFIR, YOGURT])).toBe(""); cleanup();
    expect([await mount([]), await mount(new Error("down"))]).toEqual(["", ""]);
  });
  it("stays away once it is read, until another report names the product, and only for this account", async () => {
    const onRead = vi.fn(); await mount(FOODS, [], onRead); clickBtn("Got it"); expect([screen.queryByRole("listitem"), onRead.mock.calls.length]).toEqual([null, 1]); cleanup();
    expect(await mount()).toBe(""); cleanup();
    expect(unseenReports(account, [own(KEFIR, "Kefir", null, "F-2", "F-9"), FOODS[1]]).map((f) => f.name)).toEqual(["Kefir"]);
    unbindAccount(); account = bindAccount("u2"); expect(await mount()).toContain("2 products");
  });
  it("reads only what has the right shape, and nothing when the answer is an error", async () => {
    const answer = (body: unknown, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
    answer({ foods: [FOODS[0], { ...FOODS[1], name: 4 }, { ...FOODS[1], alerts: [{ ...alert(YOGURT, "F-1"), link: "https://evil.test/x" }] }, null] });
    expect((await loadOwnFoodReports(account)).map((f) => f.name)).toEqual(["Kefir"]);
    answer({ error: "recalls_unavailable" }, 503); expect(await loadOwnFoodReports(account)).toEqual([]);
  });
});
