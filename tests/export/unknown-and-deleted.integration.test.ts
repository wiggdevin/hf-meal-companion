import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { adminClient, HAS_BRANCH, userClient } from "../helpers/supabase";
import { dropCatalogFoods, pointRequestClientAtBranch, seedCatalogFood, sessionCookieFor } from "../log/fixtures";
import { csvLines, expectJson, exportReq, syncOp } from "./_helpers";

vi.mock("server-only", () => ({}));
const { GET } = await import("../../app/api/export/route");
const run = HAS_BRANCH ? describe : describe.skip;
// Audit L3-3 and L3-8. Fresh account per run to stay isolated from shared a/b fixtures.
run("export: unknown nutrients and deleted recipes", () => {
  let admin: SupabaseClient, client: SupabaseClient, userId = "", cookie = "";
  const tag = `exp-ud-${randomUUID().slice(0, 8)}`;
  beforeAll(async () => {
    pointRequestClientAtBranch();
    admin = adminClient();
    const email = `${tag}@meal-companion.test`, password = `pw-${randomUUID()}`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) throw created.error ?? new Error("createUser");
    userId = created.data.user.id;
    client = await userClient({ id: userId, email, password });
    cookie = await sessionCookieFor(client);
  });
  afterAll(async () => { if (userId) await admin.auth.admin.deleteUser(userId); await dropCatalogFoods(admin, `${tag}-`); });
  beforeEach(resetRateLimits);
  it("progress: exports unmeasured nutrients as null/empty, and drops deleted starred recipes", async () => {
    const noFiber = await seedCatalogFood(admin, userId, { sourceId: `${tag}-nofiber`, description: "No fiber food",
      per100g: { energy_kcal: 50, protein: 5, carbohydrate: 5, fat_total: 1, fiber_total: null } });
    await syncOp(client, userId, "log_entries", randomUUID(), "create", null, {
      eaten_at: "2026-09-25T20:00:00+00:00", tz: "America/Los_Angeles", local_date: "2026-09-25",
      slot: "meal1", method: "search", items: [{ seq: 1, qty: 1, unit: "g", food_ref_id: noFiber.foodRefId, grams: 100 }] });
    const q = "kind=progress&from=2026-09-25&to=2026-09-25";
    const body = await expectJson<{ rows: { protein_g: number; fiber_g: number | null }[] }>(
      await GET(exportReq(`${q}&format=json`, cookie)), 200);
    const [header, line] = await csvLines(await GET(exportReq(`${q}&format=csv`, cookie)));
    const fiber = header.split(",").indexOf("fiber_g");
    expect([body.rows.length, body.rows[0].protein_g, body.rows[0].fiber_g]).toEqual([1, 5, null]);
    expect([fiber >= 0, line.split(",")[fiber]]).toEqual([true, ""]);
    const ing = await seedCatalogFood(admin, userId,
      { sourceId: `${tag}-r`, description: "Recipe ingredient", per100g: { energy_kcal: 100 } });
    const [kept, deleted] = [randomUUID(), randomUUID()];
    for (const id of [kept, deleted]) {
      await syncOp(client, userId, "recipes", id, "create", null, { id, name: `Recipe ${id}`, servings: 1,
        items: [{ seq: 1, food_ref_id: ing.foodRefId, qty: 1, unit: "g", grams: 100, state: "cooked" }] });
      await syncOp(client, userId, "favorites_recipes", id, "create", null, { recipe_id: id, sort: 1 });
    }
    const { data: rev } = await admin.from("recipes").select("rev").eq("id", deleted).single();
    await syncOp(client, userId, "recipes", deleted, "delete", rev!.rev as number);
    const favs = await (await GET(exportReq("kind=favorites&format=json", cookie))).json();
    expect((favs.rows as { kind: string; id: string }[]).filter((r) => r.kind === "recipe").map((r) => r.id)).toEqual([kept]);
  });
});
