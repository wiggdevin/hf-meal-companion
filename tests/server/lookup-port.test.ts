import { expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
const runLookup = vi.hoisted(() => vi.fn(async () => ({ ok: false, subject: "x", refusal: "unresolved" })));
vi.mock("@/lib/server/lookup-lane", () => ({ runLookup }));
vi.mock("@/lib/server/constraints", () => ({ getProfile: vi.fn(async () => ({
  profile: { avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [],
    conditions: ["chronic kidney disease"], notes: null }, rev: 1,
})) }));
const { defaultPorts } = await import("@/lib/server/coach-ports");
it("lookup port passes stored conditions, allergens, and turn abort signal", async () => {
  const turn = new AbortController();
  const ports = defaultPorts({} as SupabaseClient, {} as SupabaseClient, () => "id-1",
    { tz: "America/Denver", date: "2026-09-20" }, { signal: turn.signal });
  await ports.lookup("u1", "Wheat Thins");
  expect(runLookup).toHaveBeenCalledTimes(1);
  const [, userId, subject, , ctx, opts] = runLookup.mock.calls[0] as unknown as unknown[];
  expect([userId, subject, ctx, opts]).toEqual([
    "u1", "Wheat Thins", { allergens: ["peanut"], conditions: ["chronic kidney disease"] }, { signal: turn.signal },
  ]);
});
