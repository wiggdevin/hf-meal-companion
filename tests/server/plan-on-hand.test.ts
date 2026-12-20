import { describe, expect, it, vi } from "vitest";
import { type DbRow, makeFakeSupabase } from "./_helpers";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/recipe-access", () => ({ recipeAccessEnabled: () => true }));
const { readOnHand } = await import("@/lib/server/plan-on-hand");
const pantry = (name: string, confirmed_grams: number | null) =>
  ({ name, confirmed_grams, confirmed_at: "2026-10-05T12:00:00Z", source: "manual" });
describe("readOnHand pantry rows", () => {
  it("leaves out a 0 g row and keeps rows with stock or an unknown amount", async () => {
    const tables: Record<string, DbRow[]> = { shopping_pantry: [pantry("rice", 0), pantry("oats", 250), pantry("lentils", null)] };
    const client = makeFakeSupabase({}, { onQuery: (s) => ({ data: tables[s.table] ?? [], error: null }) });
    expect((await readOnHand(client, "user-1", { date: "2026-10-06", zone: "UTC" })).map((e) => e.name).sort())
      .toEqual(["lentils", "oats"]);
  });
});
