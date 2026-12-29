/** A food on the rules' avoid_food_ref_ids marks its shopping line too, also when the line carries no food id. */
import { beforeEach, expect, it, vi } from "vitest";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { withShoppingRuleMarks, type MarkableItem } from "@/lib/shopping/rule-marks";
import { mkLine } from "./_s3_ui";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";

const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
const state = vi.hoisted(() => ({ avoid: {} as Record<string, string[]>, rulesDown: false }));
vi.mock("@/lib/server/policy-profile", () => ({ readPolicyProfile: vi.fn(async (_client: unknown, userId: string) => {
  if (state.rulesDown) throw new Error("rules are down");
  return { profile: { ...EMPTY_PROFILE, avoid_food_ref_ids: state.avoid[userId] ?? [] }, rev: 1, instances: [] };
}) }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({ ...(await orig<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: vi.fn(async () => ({ status: "ready", preferenceFlags: [], byIdentity: {} })) }));
const { loadShoppingRuleContext, markShoppingItems } = await import("@/lib/server/shopping-rule-marks");
const { buildRetailerHandoffPayload } = await import("@/lib/shopping/retailer-handoff");
const { evaluateNearbyLunch, lunchCandidateToMarkable, nearbyLunchRequestSchema } = await import("@/lib/shopping/nearby-lunch");

const foods = [{ id: "own-a", user_id: A, name: "Firm tofu, cubed" }, { id: "own-b", user_id: B, name: "Firm tofu, cubed" }];
const db = (avoidMarks: Record<string, unknown>[] = []) => fakeDb({ user_foods: foods, user_food_prefs: [], food_membership_revisions: avoidMarks,
  catalog_food_revisions: [{ id: 7, catalog_food_id: 5, is_active: true, description: "Tofu, firm" }],
  food_refs: [{ id: "ref-catalog", kind: "catalog", catalog_food_id: 5, user_food_id: null },
    ...foods.map((f) => ({ id: `ref-${f.id}`, kind: "user", catalog_food_id: null, user_food_id: f.id }))] }).client;
const line = (name: string, foodDbId: string | null = null): MarkableItem =>
  ({ name, identity: foodDbId ? { foodRefId: null, catalogFoodRevisionId: null, foodDbId } as MarkableItem["identity"] : null });
const LINES = [line("firm tofu", "tofu-firm"), line("Tofu, firm"), line("Olive oil")];
const marks = async (userId: string, client = db()) => (await markShoppingItems(client, userId, LINES)).map((l) => l.ruleMark?.verdict ?? null);
const NONE = [null, null, null];

beforeEach(() => { Object.assign(state, { avoid: {}, rulesDown: false }); vi.spyOn(console, "warn").mockImplementation(() => {}); });

it.each<[string, string[], (string | null)[]]>([
  ["the catalog food", ["ref-catalog"], ["blocked", "blocked", null]],
  ["the account's own food of that name", ["ref-own-a"], ["blocked", null, null]],
  ["another account's private food", ["ref-own-b"], NONE],
  ["nothing", [], NONE],
])("avoiding %s marks its lines, and a second account keeps no mark", async (_case, avoid, expected) => {
  state.avoid = { [A]: avoid, [B]: [] };
  expect([await marks(A), await marks(B)]).toEqual([expected, NONE]);
});

const withUserFoods = (rows: Record<string, unknown>[], answer: () => Promise<unknown>) => {
  const client = db(rows), from = client.from.bind(client);
  const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => answer().then(ok, no) };
  for (const m of ["select", "eq", "in", "order", "range"]) q[m] = () => q;
  (client as unknown as { from: unknown }).from = (table: string) => table === "user_foods" ? q : from(table);
  return client;
};
const DOWN = async () => ({ data: null, error: { message: "down", code: "XX000" } });

it("a failed read never leaves a line unmarked", async () => {
  state.avoid = { [A]: ["ref-own-a"], [B]: [] };
  expect(await marks(A, withUserFoods([], DOWN))).toEqual(["unknown", "unknown", "unknown"]);
  expect(await marks(B, withUserFoods([], DOWN))).toEqual(NONE);
  state.rulesDown = true;
  expect(await marks(A)).toEqual(["unknown", "unknown", "unknown"]);
});

it("a failed read of the rules' food names keeps the foods that are known to be avoided", async () => {
  state.avoid = { [A]: ["ref-own-a"], [B]: [] };
  const client = () => withUserFoods([{ user_id: A, name_norm: "olive oil", status: "avoid" }], DOWN);
  expect(await marks(A, client())).toEqual(["unknown", "unknown", "blocked"]);
  expect(await marks(B, client())).toEqual(NONE);
  const byId = { name: "Cubes", identity: { foodRefId: "ref-own-a", catalogFoodRevisionId: null, foodDbId: null } as MarkableItem["identity"] };
  expect((await markShoppingItems(client(), A, [byId]))[0].ruleMark?.verdict).toBe("blocked");
});

it("retailer handoff and nearby lunch keep the known Avoid foods when a part of the list cannot be read", async () => {
  state.avoid = { [A]: ["ref-own-a"] };
  const client = withUserFoods([{ user_id: A, name_norm: "olive oil", status: "avoid" }], DOWN);
  const lines = [mkLine({ id: "oil", name: "Olive oil" })];
  const candidate = { id: "c1", venueName: "Deli", itemName: "Olive oil", sourceLabel: "Test menu" };
  const request = nearbyLunchRequestSchema.parse({ areaQuery: "Downtown", candidates: [candidate] });
  const markable = request.candidates!.map(lunchCandidateToMarkable);
  const ruleContext = await loadShoppingRuleContext(client, A, [...lines, ...markable]);
  expect(ruleContext.avoid).toBeNull(); // Callers that need the whole list still refuse.
  const handoff = buildRetailerHandoffPayload({ periodId: "p1", retailerKey: "other", channel: "in_store", lines, ruleContext });
  expect(handoff.uncovered.map((u) => u.reasonCode)).toEqual(["rule_blocked"]);
  expect(evaluateNearbyLunch({ request, ruleContext, liveMenuFeedConnected: false }).excluded.map((o) => o.status)).toEqual(["blocked"]);
  const unreadable = { get name() { return "Olive oil"; }, get identity(): never { return null as never; },
    get origin(): never { throw new Error("unreadable"); } };
  expect(withShoppingRuleMarks([unreadable as unknown as MarkableItem], ruleContext)[0].ruleMark?.verdict).toBe("blocked");
});

it.each<[string, () => Promise<unknown>, (string | null)[]]>([
  ["hangs", () => new Promise(() => {}), ["unknown", "unknown", "blocked"]],
  ["answers after two dropped connections", () => new Promise((ok) => setTimeout(() => ok({ data: [foods[0]], error: null }), 3_600)), ["blocked", null, "blocked"]],
])("a read of those names that %s does not hold the list back", async (_case, answer, expected) => {
  vi.useFakeTimers();
  try {
    state.avoid = { [A]: ["ref-own-a"] };
    const read = marks(A, withUserFoods([{ user_id: A, name_norm: "olive oil", status: "avoid" }], answer));
    await vi.advanceTimersByTimeAsync(4_500);
    expect(await read).toEqual(expected);
  } finally { vi.useRealTimers(); }
});
