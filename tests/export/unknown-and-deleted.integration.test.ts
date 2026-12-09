import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountHeaderFromCookie } from "@/tests/helpers/account-header";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor }
  from "../log/fixtures";

// lib/server/export.ts imports "server-only": only the marker package is stubbed.
vi.mock("server-only", () => ({}));

const { GET } = await import("../../app/api/export/route");

async function op(client: SupabaseClient, userId: string, entity: string, entityId: string,
  kind: "create" | "delete", baseRev: number | null,
  payload: Record<string, unknown> = {}): Promise<{ status: string }> {
  const { data, error } = await client.rpc("apply_sync_op", {
    p_user_id: userId,
    p_op: { op_id: randomUUID(), entity, entity_id: entityId, kind, base_rev: baseRev, payload,
      client_ts: new Date().toISOString() },
  });
  if (error) throw error;
  return data as { status: string };
}

function get(query: string, cookie: string): Request {
  return new Request(`https://app.test/api/export?${query}`,
    { headers: { cookie, ...accountHeaderFromCookie(cookie) } });
}

const run = HAS_BRANCH ? describe : describe.skip;

// Audit L3 (2026-12-08), L3-3 and L3-8. A fresh account per run: the shared a/b fixtures carry
// other suites' rows.
run("export: unknown nutrients and deleted recipes", () => {
  let admin: SupabaseClient;
  const tag = `exp-ud-${randomUUID().slice(0, 8)}`;
  let userId = "";
  let client: SupabaseClient;
  let cookie = "";

  beforeAll(async () => {
    pointRequestClientAtBranch();
    admin = adminClient();
    const email = `${tag}@meal-companion.test`;
    const password = `pw-${randomUUID()}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("createUser");
    userId = created.data.user.id;
    client = await userClient({ id: userId, email, password });
    cookie = await sessionCookieFor(client);
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
    await dropCatalogFoods(admin, `${tag}-`);
  });

  beforeEach(() => {
    resetRateLimits();
  });

  it("progress: a nutrient no logged item measured exports as null, not 0", async () => {
    const noFiber = await seedCatalogFood(admin, userId, { sourceId: `${tag}-nofiber`,
      description: "No fiber food", per100g: { energy_kcal: 50, protein: 5, carbohydrate: 5,
        fat_total: 1, fiber_total: null } });
    const id = randomUUID();
    const logged = await op(client, userId, "log_entries", id, "create", null, {
      eaten_at: "2026-09-25T20:00:00+00:00", tz: "America/Los_Angeles", local_date: "2026-09-25",
      slot: "meal1", method: "search",
      items: [{ seq: 1, qty: 1, unit: "g", food_ref_id: noFiber.foodRefId, grams: 100 }] });
    expect(logged.status).toBe("applied");

    const json = await GET(get("kind=progress&format=json&from=2026-09-25&to=2026-09-25", cookie));
    expect(json.status).toBe(200);
    const body = await json.json();
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].protein_g).toBe(5);
    expect(body.rows[0].fiber_g).toBeNull();

    const csv = await GET(get("kind=progress&format=csv&from=2026-09-25&to=2026-09-25", cookie));
    const [header, line] = (await csv.text()).trim().split("\r\n");
    const fiber = header.split(",").indexOf("fiber_g");
    expect(fiber).toBeGreaterThan(-1);
    expect(line.split(",")[fiber]).toBe("");
  });

  it("favorites: a starred recipe drops out once the recipe is deleted", async () => {
    const ingredient = await seedCatalogFood(admin, userId, { sourceId: `${tag}-r`,
      description: "Recipe ingredient", per100g: { energy_kcal: 100 } });
    const [kept, deleted] = [randomUUID(), randomUUID()];
    for (const id of [kept, deleted]) {
      expect((await op(client, userId, "recipes", id, "create", null, { id, name: `Recipe ${id}`,
        servings: 1, items: [{ seq: 1, food_ref_id: ingredient.foodRefId, qty: 1, unit: "g",
          grams: 100, state: "cooked" }] })).status).toBe("applied");
      expect((await op(client, userId, "favorites_recipes", id, "create", null,
        { recipe_id: id, sort: 1 })).status).toBe("applied");
    }
    const { data: rev } = await admin.from("recipes").select("rev").eq("id", deleted).single();
    expect((await op(client, userId, "recipes", deleted, "delete", rev!.rev as number))
      .status).toBe("applied");

    const body = await (await GET(get("kind=favorites&format=json", cookie))).json();
    const recipeIds = body.rows.filter((r: { kind: string }) => r.kind === "recipe")
      .map((r: { id: string }) => r.id);
    expect(recipeIds).toEqual([kept]);
  });
});
