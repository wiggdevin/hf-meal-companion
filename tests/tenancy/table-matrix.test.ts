// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, adminClient, ensureUser, userClient, type TestUser } from "../helpers/supabase";
import { dropCatalogFoods, seedCatalogFood } from "../log/fixtures";
import manifest from "./table-ops.json";
import { OPS, probe, purge, type Op } from "./seed";

type Entry = { ops: string[]; seed: string; overgrants?: string[] };
const entries = Object.entries(manifest as Record<string, Entry>);
const OVERGRANT = " (OVERGRANT: the database allows it, the spec does not declare it)";

describe.skipIf(!HAS_BRANCH)("declared operations matrix (spec 3.2)", () => {
  let [a, b, asA] = [{} as TestUser, {} as TestUser, {} as SupabaseClient];
  beforeAll(async () => {
    [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    await purge([a.id, b.id]);
    asA = await userClient(a);
  });
  afterAll(async () => { await purge([a.id, b.id]); await dropCatalogFoods(adminClient(), "tenancy-shared-"); });
  it("food_refs: a shared catalog ref stays readable to A (control for user refs)", async () => {
    const food = await seedCatalogFood(adminClient(), b.id, {
      sourceId: `tenancy-shared-${crypto.randomUUID()}`, description: "Tenancy shared food", per100g: { protein: 1 } });
    const { data, error } = await asA.from("food_refs").select("id").eq("id", food.foodRefId);
    expect([error, data]).toEqual([null, [{ id: food.foodRefId }]]);
  });
  for (const [table, entry] of entries) for (const op of OPS) {
    const [declared, over] = [entry.ops.includes(op), entry.overgrants?.includes(op) ?? false];
    const label = over ? `${table}: ${op} on A's own row works today${OVERGRANT}`
      : `${table}: ${op} on A's own row ${declared ? "works" : "is refused"}`;
    it(label, async () => {
      const r = await probe(asA, entry.seed, op as Op, a.id, a.id);
      if (over) expect({ affected: r.affected, error: r.error }).toEqual({ affected: 1, error: null });
      else expect({ affected: r.affected > 0, error: r.error }).toMatchObject({ affected: declared });
    });
    it(`${table}: ${op} on B's row reaches nothing`, async () => {
      expect((await probe(asA, entry.seed, op as Op, b.id, a.id)).affected).toBe(0);
    });
  }
});
