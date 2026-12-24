import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { validateToolCall } from "@/lib/coach/dispatch";
import { toMessageView } from "@/lib/coach/message-view";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { REGISTRY } from "@/lib/coach/registry";
import { SLOT_IDS } from "@/lib/coach/types";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { makeFakeDb } from "@/tests/coach/_w4c1_db";
import { legacyMeal } from "@/tests/coach/blocks/_w4c1_b2_helpers";
import { barcodeResponse } from "@/tests/coach/editors/fixtures";

vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
const { requireUser } = await import("@/lib/server/auth");
const { GET } = await import("@/app/api/coach/threads/[id]/route");
const ID = "3f1b1a2c-0000-4000-8000-000000000001";
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD"), noArgs = z.object({}), dateArgs = z.object({ date });
const PRE_B1_INPUTS = {
  get_day: dateArgs, get_plan: dateArgs, get_entries: dateArgs, get_recipes: z.object({ query: z.string().min(1).max(80).optional() }),
  get_week_totals: z.object({ weekStart: date }), get_targets: noArgs, get_expenditure_status: noArgs,
  search_foods: z.object({ query: z.string().min(1).max(64), limit: z.number().int().min(1).max(10).optional() }),
  get_constraints: noArgs, get_recent_gut_log: z.object({ days: z.number().int().min(1).max(30).optional() }),
  draft_log_entry: z.object({ slot: z.enum(SLOT_IDS), items: z.array(z.object({
    name: z.string().min(1).max(80), grams: z.number().positive().max(2000) })).min(1).max(6) }),
  compose_meal: z.object({ wish: z.string().min(1).max(200), slot: z.enum(SLOT_IDS).optional(),
    servings: z.number().int().min(1).max(4).optional() }),
  suggest_options: z.object({ kind: z.enum(["meal", "snack", "recipe"]), count: z.number().int().min(1).max(5).default(3),
    slot: z.enum(SLOT_IDS).optional(), fitRemaining: z.boolean().optional(), wish: z.string().min(1).max(200).optional() }),
} as const;
const schemaBlocks = [
  { kind: "log_draft", v: 1, id: "draft-1", source: "barcode", localDate: "2026-09-19", status: "pending",
    policy: { blocked: false }, draft: barcodeResponse },
  { kind: "chart", v: 1, id: "chart-1", chart: "weight_trend", days: 30, unit: "lb", caption: "Weight over 30 days",
    series: [{ label: "Weight", points: [{ x: "2026-09-19", y: 127 }] }] },
  { kind: "quick_replies", v: 1, id: "quick-1", options: ["Yes", "No"] },
  { kind: "food_search", v: 1, id: "search-1", query: "rice", intent: "log", truncated: false,
    results: [{ foodRefId: "ref-1", revisionId: "71", name: "Rice", status: "eats" }] },
  { kind: "food_ideas", v: 1, id: "ideas-1", ideas: [legacyMeal] },
] as const;

describe("uiBlockSchema, tool validation, prompt, and replay", () => {
  it.each(schemaBlocks)("accepts $kind v1", (b) => expect(uiBlockSchema.safeParse(b).success).toBe(true));
  it("rejects unknown kind/version and replays valid blocks + legacy composed cards", () => {
    expect([uiBlockSchema.safeParse({ kind: "weather", v: 1, id: "x" }).success,
      uiBlockSchema.safeParse({ ...schemaBlocks[1], v: 2 }).success]).toEqual([false, false]);
    const view = toMessageView({ id: "m1", role: "assistant", content: "Still readable", seq: 2,
      created_at: "2026-09-19T16:00:00.000Z", tool_calls: { blocks: [
        { kind: "unknown", v: 1, id: "bad" }, { kind: "quick_replies", v: 1, id: "good", options: ["Yes", "No"] }] } });
    expect([view.content, view.blocks, toMessageView({ id: "m2", role: "assistant", content: "Here it is", seq: 4,
      created_at: "2026-09-19T16:00:00.000Z", tool_calls: { composed: legacyMeal } }).composed]).toEqual([
      "Still readable",
      [{ kind: "quick_replies", v: 1, id: "good", options: ["Yes", "No"], provenance: { ai: true, source: "model" } }],
      [legacyMeal],
    ]);
  });
  it("keeps 13 pre-B1 schemas, strips chart data, rejects bad tool args, and preserves prompt guidance", () => {
    const preB1 = REGISTRY.filter((t) => t.name in PRE_B1_INPUTS), js = z.toJSONSchema;
    expect(preB1).toHaveLength(13);
    for (const t of preB1) expect(js(t.input), t.name).toEqual(js(PRE_B1_INPUTS[t.name as keyof typeof PRE_B1_INPUTS]));
    expect(validateToolCall("show_chart", { chart: "weight_trend", days: 30, unit: "stones",
      series: [{ label: "Invented", points: [{ x: "today", y: 999 }] }] }))
      .toMatchObject({ ok: true, args: { chart: "weight_trend", days: 30 } });
    for (const [name, args] of [["show_chart", { chart: "weight_trend", days: 6 }], ["show_chart", { chart: "unknown" }],
      ["quick_replies", { options: ["one"] }], ["quick_replies", { options: ["1", "2", "3", "4", "5"] }],
      ["search_foods", { query: "rice", intent: "delete" }], ["search_foods", { query: "rice", intent: "browse", limit: 11 }],
    ] as const) {
      expect(() => validateToolCall(name, args)).not.toThrow();
      expect(validateToolCall(name, args).ok).toBe(false);
    }
    const prompt = buildSystemPrompt({ constraints: { avoid_allergens: ["gluten", "dairy", "apple"],
      avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null }, today: "2026-09-19" });
    for (const s of ["never more than one block kind", "No weigh-ins yet", "search_foods", "quick_replies", "suggest_options",
      "server hydrates", "not a clinician", "never read symptoms, medication or test results"]) expect(prompt).toContain(s);
  });
});
describe("GET /api/coach/threads/[id] replay", () => {
  beforeEach(() => {
    resetRateLimits();
    vi.stubEnv("COACH_ENABLED", "1");
    vi.mocked(requireUser).mockResolvedValue({ userId: "u1", client: makeFakeDb({ tables: {
      coach_threads: [{ id: ID, user_id: "u1", title: "Chat", kind: "chat",
        last_message_at: "2026-09-19T16:00:00.000Z", deleted_at: null }],
      coach_messages: [{ id: "m1", thread_id: ID, role: "assistant", content: "Readable", seq: 1,
        created_at: "2026-09-19T16:00:00.000Z", tool_calls: { blocks: [{ kind: "future", v: 9, id: "nope" }], composed: legacyMeal } }],
    } }).client });
  });
  const get = (path: string, id = ID) =>
    GET(new Request(`https://app.test/api/coach/threads/${path}`), { params: Promise.resolve({ id }) });
  it("returns CoachMessageView rows, omits unknown blocks, and adapts legacy composed cards", async () => {
    const res = await get(ID);
    expect([res.status, (await res.json()).messages]).toEqual([200, [{ id: "m1", role: "assistant", content: "Readable",
      seq: 1, createdAt: "2026-09-19T16:00:00.000Z", composed: [legacyMeal] }]]);
  });
  it.each(["abc", "2.5", "0", "51", "-1"])("400s a bad ?limit=%s", async (l) => expect((await get(`${ID}?limit=${l}`)).status).toBe(400));
  it("400s a malformed thread id", async () => expect((await get("thread-1", "thread-1")).status).toBe(400));
});
