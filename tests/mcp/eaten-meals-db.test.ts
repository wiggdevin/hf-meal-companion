/**
 * JA-001 and `preview_day` against a real Postgres: an eaten planned meal stored through the phone's
 * own sync operation is what a connected agent reads, and another account's token reads none of it.
 * Skips itself without a test database.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { registerTools } from "@/lib/mcp/registry";
import { createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";

vi.mock("server-only", () => ({}));
const DATE = "2027-03-08";
const AT = "2027-03-08T18:00:00.000Z";
const PLATE = { "meal-2": { baseMealId: null, title: "Fixture plate", components: [{ name: "Fixture food", qty: 1,
  unit: "whole", role: "protein", macros: { kcal: 595, protein: 40, carbs: 50, fat: 20 } }] } };
type Meal = Record<string, unknown>;
type Handler = (input: object) => Promise<{ isError?: boolean; content: { text: string }[] }>;

describe.skipIf(!HAS_BRANCH)("eaten planned meals over MCP on a real database", () => {
  let a: { client: SupabaseClient; userId: string };
  let b: { client: SupabaseClient; userId: string };
  let admin: SupabaseClient;
  beforeAll(async () => { ({ a, b, admin } = await createTestUsers()); });
  beforeEach(async () => { await Promise.all([resetUser(a.userId), resetUser(b.userId)]); });

  async function call(userId: string, name: string) {
    const handlers = new Map<string, Handler>();
    registerTools({ registerTool(tool: string, _: unknown, handler: Handler) { handlers.set(tool, handler); } } as never,
      { admin, userId });
    const answer = await handlers.get(name)!({ date: DATE });
    expect(answer.isError, answer.content[0].text).toBeFalsy();
    return JSON.parse(answer.content[0].text);
  }
  async function save(baseRev: number | null, eatenAt: string | null, changedAt: string) {
    const { data, error } = await a.client.rpc("apply_sync_op", { p_user_id: a.userId, p_op: {
      op_id: randomUUID(), entity: "plan_days", entity_id: DATE, kind: baseRev === null ? "create" : "update",
      base_rev: baseRev, client_ts: changedAt, payload: { swaps: {}, slot_notes: {}, item_overrides: PLATE,
        eaten_slots: { "meal-2": { eaten_at: eatenAt, changed_at: changedAt } } } } });
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: "applied" });
    const row = await admin.from("plan_days").select("rev").eq("user_id", a.userId).eq("local_date", DATE).single();
    return Number(row.data!.rev);
  }
  const slot = (body: { slots: Meal[] }) => body.slots.find((row) => row.slot === "meal-2");

  it("reads the stored tick and its undo, and nothing for another account", async () => {
    const rev = await save(null, AT, AT);
    expect(await call(a.userId, "get_today")).toMatchObject({
      meals: [{ slot: "meal-2", source: "planned", name: "Fixture plate", kcal: 595 }] });
    const eaten = await call(a.userId, "preview_day");
    expect(eaten.computedFrom.planRev).toBe(rev);
    expect(slot(eaten)).toMatchObject({ state: "eaten", name: "Fixture plate", kcal: 595 });

    expect((await call(b.userId, "get_today")).meals).toEqual([]);
    const other = await call(b.userId, "preview_day");
    expect(other.computedFrom.planRev).toBeNull();
    expect(JSON.stringify(other)).not.toContain("Fixture");

    const undone = await save(rev, null, "2027-03-08T18:05:00.000Z");
    expect((await call(a.userId, "get_today")).meals).toEqual([]);
    const planned = await call(a.userId, "preview_day");
    expect(planned.computedFrom.planRev).toBe(undone);
    expect(slot(planned)).toMatchObject({ state: "planned", name: "Fixture plate", kcal: 595 });
  });
});
