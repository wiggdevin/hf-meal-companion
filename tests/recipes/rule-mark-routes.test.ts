/** Planning/selection routes carry `ruleMark` (+ `ruleFlags`), fail closed, keep eaten unmarked, and log consumed. */
import { beforeEach, expect, it, vi } from "vitest";
import { cand, postJson, stubClient } from "./_support";

const m = vi.hoisted(() => ({
  candidates: vi.fn(), detail: vi.fn(), selMark: vi.fn(), marks: vi.fn(), accept: vi.fn(), preview: vi.fn(), rpc: vi.fn(),
  tables: {} as Record<string, unknown>, errors: {} as Record<string, unknown>,
  previewRow: { kind: "recipe", proof: { choices: [{ recipeId: "" }] } } as Record<string, unknown>,
}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: vi.fn(async () => undefined) }));
vi.mock("@/lib/server/recipe-candidates", async (orig) => ({
  ...(await orig<typeof import("@/lib/server/recipe-candidates")>()),
  loadMarkedRecipeCandidates: m.candidates, loadMarkedRecipeDetail: m.detail,
  acceptedSelectionRuleMark: m.selMark, acceptedSelectionRuleMarks: m.marks,
}));
vi.mock("@/lib/server/recipe-plan", () => ({
  acceptPreview: m.accept, previewRecipe: m.preview, noStore: { "Cache-Control": "no-store" } }));
vi.mock("@/lib/server/recipe-access", () => ({ requireRecipeUser: vi.fn(async () => ({ userId: "account",
  client: stubClient((t) => m.errors[t] ? { data: null, error: m.errors[t] } : { data: m.tables[t] ?? [] }, m.rpc,
    (t) => ({ data: t === "recipe_plan_previews" ? m.previewRow : (m.tables[t] as unknown[] | undefined)?.[0] ?? null })) })) }));

const searchR = await import("@/app/api/recipes/route");
const detailR = await import("@/app/api/recipes/[id]/route");
const planIdR = await import("@/app/api/recipes/[id]/plan/route");
const previewR = await import("@/app/api/recipes/[id]/preview/route");
const planR = await import("@/app/api/recipes/plan/route");
const consumedR = await import("@/app/api/recipes/consumed/route");
const { RecipeRulesUnchecked, withRuleMark } = await import("@/lib/server/recipe-candidates");

const [RID, SID] = ["33333333-3333-4333-8333-333333333333", "11111111-1111-4111-8111-111111111111"];
const clear = cand({ revisionId: "rev" });
const blocked = cand({ revisionId: "rev-2" },
  { status: "blocked", reasons: [{ code: "avoid_list", message: "Peanuts are on your Avoid list." }] });
const unk = { verdict: "unknown" as const, reason: "This recipe could not be checked against your current food rules." };
const vegan = { verdict: "blocked", reason: "chicken breast: does not fit your food rules." };
const row = (id: string, slot: string) => ({ id, local_date: "2026-10-06", slot_id: slot, recipe_id: "chicken-bowl",
  recipe_revision_id: `${id}-rev`, recipe_name: "Chicken bowl", serving_fraction: 1, ingredient_snapshot: [],
  nutrition_snapshot: {}, exact_fit_available: true, approximate_fit_available: true, evidence_issues: [],
  plan_revision: 1, accepted_at: "2026-10-01T12:00:00Z" });
const getPlan = () => planR.GET(new Request("http://x/api/recipes/plan?start=2026-10-06&end=2026-10-06"));
const getDet = () => detailR.GET(new Request(`http://x/api/recipes/${RID}`), { params: Promise.resolve({ id: RID }) });
const postConsumed = () => consumedR.POST(new Request("http://x/api/recipes/consumed", { method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ requestId: "22222222-2222-4222-8222-222222222222", localDate: "2026-10-06",
    slotId: "meal-2", selectionId: SID, planRevision: 1, actualServings: 1 }) }));

beforeEach(() => {
  for (const fn of [m.candidates, m.detail, m.selMark, m.marks, m.accept, m.preview, m.rpc]) fn.mockReset();
  m.tables = {}; m.errors = {}; m.previewRow = { kind: "recipe", proof: { choices: [{ recipeId: RID }] } };
});

it("carries ruleMark/ruleFlags on planning routes and fails closed on rule errors", async () => {
  m.candidates.mockResolvedValue({ candidates: [clear, blocked].map(withRuleMark),
    noResultReasons: [], rulesFingerprint: "fp", preferenceFlags: ["vegan"] });
  const r1 = await searchR.GET(new Request("http://x/api/recipes?q=stew")); const b1 = await r1.json();
  expect([r1.status, b1.ruleFlags, b1.count, b1.recipes.map((x: { ruleMark: unknown }) => x.ruleMark)])
    .toEqual([200, ["vegan"], 2, [null, { verdict: "blocked", reason: "Peanuts are on your Avoid list." }]]);

  m.detail.mockResolvedValue({ recipe: withRuleMark(blocked), rulesFingerprint: "fp", preferenceFlags: [] });
  const d1 = await (await getDet()).json();
  expect([d1.ruleMark, d1.ruleFlags, d1.revisionId]).toEqual([
    { verdict: "blocked", reason: "Peanuts are on your Avoid list." }, [], "rev-2"]);

  m.candidates.mockResolvedValue({ candidates: [{ ...clear, ruleMark: unk }], noResultReasons: [unk.reason],
    rulesFingerprint: null });
  const b2 = await (await searchR.GET(new Request("http://x/api/recipes?q=stew"))).json();
  expect([b2.recipes[0].ruleMark, "ruleFlags" in b2]).toEqual([unk, false]);
  m.detail.mockResolvedValue({ recipe: { ...clear, ruleMark: unk }, rulesFingerprint: null });
  const r2 = await getDet(); const d2 = await r2.json();
  expect([r2.status, d2.ruleMark, "ruleFlags" in d2]).toEqual([200, unk, false]);

  m.preview.mockRejectedValue(new RecipeRulesUnchecked(unk));
  expect(await postJson(previewR.POST, `http://x/api/recipes/${RID}/preview`, { date: "2026-10-06", slotId: "meal-2" }, RID))
    .toEqual({ status: 422, body: { error: "recipe_rules_unchecked", message: unk.reason, ruleMark: unk } });

  const sel = { id: "sel", recipeRevisionId: "rev", ingredientSnapshot: [] };
  const body = { previewId: "44444444-4444-4444-8444-444444444444", requestId: "55555555-5555-4555-8555-555555555555",
    acceptApproximate: false };
  m.accept.mockResolvedValue({ selections: [sel] });
  m.selMark.mockResolvedValue({ ruleMark: { verdict: "unknown",
    reason: "A substituted ingredient has not been checked against your current food rules." }, preferenceFlags: ["no_peanuts"] });
  const a1 = await postJson(planIdR.POST, `http://x/api/recipes/${RID}/plan`, body, RID);
  expect([a1.status, a1.body.ruleFlags]).toEqual([200, ["no_peanuts"]]);
  expect(a1.body.selection).toMatchObject({ id: "sel", ruleMark: { verdict: "unknown" } });
  expect(m.selMark).toHaveBeenCalledWith(expect.anything(), "account", sel);
  m.selMark.mockResolvedValue({ ruleMark: null });
  const a2 = (await postJson(planIdR.POST, `http://x/api/recipes/${RID}/plan`, body, RID)).body;
  expect([a2.selection.ruleMark, "ruleMark" in a2.selection, "ruleFlags" in a2]).toEqual([null, true, false]);
});

it("marks uneaten selections with steps, omits eaten marks, fails closed, and logs consumed recipes", async () => {
  const method = [{ seq: 1, text: "Warm the pot." }];
  m.tables.recipe_plan_selections = [row("open", "meal-2"), row("eaten", "meal-3"), row("gone", "meal-4")];
  m.tables.plan_days = [{ local_date: "2026-10-06", eaten_slots: { "meal-3": { eaten_at: "2026-10-06T12:00:00Z" } } }];
  m.marks.mockResolvedValue(Object.assign(new Map([["open", null], ["gone", null]]),
    { steps: new Map([["open-rev", method], ["eaten-rev", method]]) }));
  const s1 = await (await getPlan()).json();
  expect(s1.selections.map(({ id, steps }: { id: string; steps?: unknown }) => [id, steps]))
    .toEqual([["open", method], ["eaten", undefined], ["gone", undefined]]);

  m.marks.mockClear(); m.tables.recipe_plan_selections = [row("open", "meal-2"), row("eaten", "meal-3")];
  m.marks.mockResolvedValue(Object.assign(new Map([["open", vegan]]), { preferenceFlags: ["vegan"] }));
  const r2 = await getPlan(); const s2 = await r2.json();
  expect([r2.status, s2.ruleFlags, m.marks.mock.calls[0][2].map((e: { id: string }) => e.id),
    "ruleMark" in s2.selections[1]]).toEqual([200, ["vegan"], ["open"], false]);
  expect(s2.selections.map(({ id, ruleMark }: { id: string; ruleMark: unknown }) => [id, ruleMark]))
    .toEqual([["open", vegan], ["eaten", undefined]]);

  m.tables.recipe_plan_selections = [row("open", "meal-2")]; m.marks.mockResolvedValue(new Map());
  expect((await (await getPlan()).json()).selections[0].ruleMark.verdict).toBe("unknown");
  m.tables.recipe_plan_selections = [row("open", "meal-2"), row("eaten", "meal-3")];
  m.errors.plan_days = { message: "down" }; m.marks.mockResolvedValue(new Map([["open", null], ["eaten", null]]));
  const r4 = await getPlan(); const s4 = await r4.json();
  expect([r4.status, s4.selections.map((e: { ruleMark: { verdict: string } | null }) => e.ruleMark?.verdict)])
    .toEqual([200, ["unknown", "unknown"]]);

  m.marks.mockClear(); m.rpc.mockResolvedValue({ data: { row: { local_date: "2026-10-06" } }, error: null });
  m.tables.recipe_plan_selections = [{ id: SID, recipe_revision_id: "rev", ingredient_snapshot: [{ seq: 1, name: "peanuts" }] }];
  m.marks.mockResolvedValue(new Map([[SID, vegan]]));
  const c1 = await postConsumed();
  expect([c1.status, await c1.json()]).toEqual([200, { row: { local_date: "2026-10-06" }, ruleMark: vegan }]);
  expect(m.rpc).toHaveBeenCalledWith("recipe_log_consumed", expect.anything());
  expect(m.marks.mock.calls[0][2]).toEqual([{ id: SID, recipeRevisionId: "rev",
    ingredientSnapshot: [{ seq: 1, name: "peanuts" }] }]);
  m.tables.recipe_plan_selections = [{ id: SID, recipe_revision_id: "rev" }]; m.marks.mockRejectedValue(new Error("down"));
  const c2 = await postConsumed();
  expect([c2.status, (await c2.json()).ruleMark.verdict]).toEqual([200, "unknown"]);
});
