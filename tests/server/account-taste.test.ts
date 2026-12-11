/**
 * Phase 20 1b R3 (spec D9): `accountTasteValues` (lib/server/meal-snapshot-v3.ts), the account's
 * `pref-2` taste values for recipe ranking and the shopping planner, over the same in-memory
 * PostgREST double as the snapshot v3 tests. `undefined` (never `{}`) for a closed world and for
 * any failed read; a value map keyed by food name key (`foodKey`) for an open world, equal to the
 * snapshot's own `z` for the same food.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables, type WorldOptions } from "@/tests/helpers/world-fixtures";

vi.mock("server-only", () => ({}));
const evidence = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()),
  loadSuggestionEvidence: async () => evidence.answer,
}));

const { accountTasteValues, mealSnapshotV3 } = await import("@/lib/server/meal-snapshot-v3");

const NOW = new Date("2026-10-06T15:00:00Z");
const NEUTRAL = () => ({ prior: { status: "neutral" as const, reason: "country_unset" as const }, cohort: "national" });

beforeEach(() => {
  evidence.answer = eatsEvidence();
  vi.stubEnv("OPEN_WORLD_ENABLED", "1");
  vi.stubEnv("OPEN_WORLD_USER_IDS", "*");
});

function client(options: WorldOptions) {
  const base = worldTables(options);
  base.user_settings = base.user_settings.map((row) => ({ ...row, slot_times: {}, shift_minutes: 0, meals_per_day: 4,
    time_zone: "UTC", cuisines: ["mediterranean"], country_code: "US", sex: "female", birth_year: 1990 }));
  return fakeDb(base as Record<string, Row[]>).client;
}

describe("account taste values (1b R3)", () => {
  it("is undefined for a closed world", async () => {
    expect(await accountTasteValues(client({ world: "closed" }), A, NOW, { prior: NEUTRAL })).toBeUndefined();
  });

  it("is undefined, never a throw, when a read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = () => { throw new Error("prior table down"); };
    expect(await accountTasteValues(client({ world: "open" }), A, NOW, { prior: failing })).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("account taste values unavailable", { error: "prior table down" });
    warn.mockRestore();
  });

  it("is undefined when the taste-history read fails, while the snapshot keeps its neutral fallback", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const taste = async () => { throw new Error("history down"); };
    expect(await accountTasteValues(client({ world: "open" }), A, NOW, { prior: NEUTRAL, taste })).toBeUndefined();
    expect(await mealSnapshotV3(client({ world: "open" }), A, NOW, { prior: NEUTRAL, taste })).toHaveProperty("foods");
    error.mockRestore();
  });

  it("is a value map keyed by food name key for an open world, the snapshot's own z", async () => {
    const taste = await accountTasteValues(client({ world: "open" }), A, NOW, { prior: NEUTRAL });
    expect(taste).toBeDefined();
    const values = taste!.values;
    expect(Object.keys(values).length).toBeGreaterThan(0);
    // Keys are name keys (trimmed, lower case), never row or universe ids.
    for (const key of Object.keys(values)) {
      expect(key).toBe(key.trim().toLowerCase().replace(/\s+/g, " "));
      expect(key.startsWith("universe:")).toBe(false);
    }
    const snapshot = await mealSnapshotV3(client({ world: "open" }), A, NOW, { prior: NEUTRAL }) as {
      foods: Record<string, { z: { base: number } }> };
    // The own row "chicken" is named "Chicken breast, roasted" (tests/helpers/world-fixtures.ts).
    expect(values["chicken breast, roasted"]?.base).toBe(snapshot.foods.chicken.z.base);
    // Every alias target is a pool name key; a universe food is reached by its own id.
    for (const key of Object.values(taste!.alias)) expect(key).toBe(key.trim().toLowerCase().replace(/\s+/g, " "));
    expect(Object.keys(taste!.alias).some((id) => !id.includes(" "))).toBe(true);
  });
});
