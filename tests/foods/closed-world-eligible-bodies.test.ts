/** Phase 18 W2b/W8: closed-account v1/v2 `GET /api/foods/eligible` bodies match goldens; v3 equals v2. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/ratelimit", () => ({ enforceRateLimit: async () => undefined }));
vi.mock("@/lib/server/auth", async (orig) => ({ ...(await orig<typeof import("@/lib/server/auth")>()),
  requireUser: async () => ({ userId: A, client: db.client }) }));
vi.mock("@/lib/coach/suggest-policy", async (orig) => ({ ...(await orig<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async () => ({ status: "ready", preferenceFlags: [], byIdentity: {
    "ref:ref-eggs": facts([]), "ref:ref-toast": facts(["peanut"]), "ref:ref-banana": facts([]), "ref:cat-501": facts([]),
  } }) }));

const facts = (tags: string[]) => ({
  allergenTags: tags, allergenEvidence: tags.includes("peanut") ? {} : { peanut: { level: "not_listed", labelComplete: true } },
  checkedAllergens: [], ingredientsText: null, policyCategories: [], noCook: null, onEatsList: true, onAvoidList: false,
  facets: { human_food: { p: 1, rubricVersion: 1, judgedAt: "2026-10-01" } }, role: "protein",
});
const own = (id: string, name: string, [p, c, f]: [number, number, number]) => ({
  id, user_id: A, name, catalog_food_id: null, per_100g: { protein: p, carbohydrate: c, fat_total: f },
});
const FOODS = [own("eggs", "Eggs, whole, cooked", [12.6, 0.7, 9.5]),
  own("toast", "Toast, whole wheat", [13, 43, 4.5]), own("banana", "Banana", [1.1, 23, 0.3])];
const tables = (): Record<string, Row[]> => ({
  constraint_profiles: [{ user_id: A, rev: 4, conditions: ["celiac"], notes: null, avoid_allergens: ["peanut"],
    avoid_food_ref_ids: [], banned_categories: [], custom_rules: [], rule_review_required: false,
    rule_reviewed_at: null, condition_review_required: false }],
  user_dietary_profiles: [],
  user_settings: [{ user_id: A, slot_times: {}, shift_minutes: 0, meals_per_day: 3, time_zone: "UTC",
    diet_prefs: { flags: ["vegetarian"] }, changed_at: "2026-10-01T00:00:00.000Z", food_world: "closed" }],
  user_food_prefs: [...FOODS.map((f) => ({ user_id: A, food_ref_id: `ref-${f.id}`, status: "eats", role: null })),
    { user_id: A, food_ref_id: "cat-501", status: "eats", role: null },
    { user_id: A, food_ref_id: "ref-avoided", status: "avoid", role: null }],
  food_refs: [...FOODS.map((f) => ({ id: `ref-${f.id}`, kind: "user", catalog_food_id: null, user_food_id: f.id, user_foods: f })),
    { id: "cat-501", kind: "catalog", catalog_food_id: 501, user_food_id: null, user_foods: null }],
  catalog_food_revisions: [{ id: 9001, catalog_food_id: 501, description: "Tuna, canned in water", is_active: true,
    catalog_food_nutrients: [{ nutrient_code: "protein", amount_per_100g: 25 }] }],
  target_profiles: [], log_entries: [], log_items: [],
});
const FIXTURES = path.join(process.cwd(), "tests/foods/fixtures"); const UPDATE = process.env.UPDATE_GOLDEN === "1";

describe("a closed account's eligible bodies are byte-identical to main (W2b acceptance 6)", () => {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-05T15:00:00Z")); });
  afterAll(() => { vi.useRealTimers(); });
  it.each([["v1", null, "closed-world-eligible-v1.json"], ["v2", "2", "closed-world-eligible-v2.json"],
    ["v3 for a closed account is main's v2 body", "3", "closed-world-eligible-v2.json"]])("%s", async (_l, v, fileName) => {
    if (v === "3") expect(UPDATE).toBe(false);
    db.client = fakeDb(tables()).client; const { GET } = await import("@/app/api/foods/eligible/route");
    const res = await GET(new Request(`https://app.test/api/foods/eligible${v ? `?v=${v}` : ""}`));
    expect(res.status).toBe(200); const text = await res.text(); const file = path.join(FIXTURES, fileName);
    if (UPDATE) writeFileSync(file, text); expect(existsSync(file)).toBe(true); expect(text).toBe(readFileSync(file, "utf8"));
  });
});
