import { describe, expect, it } from "vitest";
import { profileSeedFor, profileTdeeFor } from "@/lib/server/profile-tdee";
import { ok, stubClient } from "@/tests/helpers/coloc/lib/server/_harness";

const COMPLETE = { sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 60,
  body_fat_pct: null, activity_level: "moderate" };
const seed = (row: Record<string, unknown> | null) =>
  profileSeedFor(stubClient(() => ok(row)) as never, "u1", "2026-09-19");

describe("profileSeedFor — the account's own prior and BMR (Devin, 2026-09-22)", () => {
  it.each([
    ["Mifflin BMR and TDEE for a complete profile", COMPLETE, { tdeeKcal: 1848, bmrKcal: 1320 }],
    ["Katch-McArdle for recent measured body fat", { ...COMPLETE, body_fat_pct: 25,
      body_fat_source: "inbody", body_fat_measured_on: "2026-08-01" },
    { bmrKcal: 1342, tdeeKcal: Math.round(1342 * 1.4) }],
    ["midpoint BMR for sex: 'unspecified'", { ...COMPLETE, sex: "unspecified" }, { bmrKcal: 1403 }],
  ])("uses %s", async (_l, row, expected) => expect(await seed(row)).toMatchObject(expected));
  it("uses Mifflin-St Jeor for a typed body fat, or a source it does not know", async () => {
    for (const p of [{}, { body_fat_source: "typed_unknown" },
      { body_fat_source: "guess", body_fat_measured_on: "2026-08-01" }]) {
      expect((await seed({ ...COMPLETE, body_fat_pct: 25, ...p }))?.bmrKcal).toBe(1320);
    }
  });
  it.each([
    ["incomplete profile", [null, { ...COMPLETE, sex: null }, { ...COMPLETE, activity_level: "hard" }]],
    ["impossible dimensions", [{ ...COMPLETE, weight_kg: 0 }, { ...COMPLETE, height_cm: 0 },
      { ...COMPLETE, weight_kg: -5 }, { ...COMPLETE, body_fat_pct: 100 },
      { ...COMPLETE, body_fat_pct: -1 }, { ...COMPLETE, birth_year: 1800 }]],
  ])("returns null for %s", async (_l, rows) => {
    for (const r of rows) await expect(seed(r), JSON.stringify(r)).resolves.toBeNull();
  });
  it("keeps the display headline on the same number as the seed", async () => {
    await expect(profileTdeeFor(stubClient(() => ok(COMPLETE)) as never, "u1", "2026-09-19")).resolves.toBe(1848);
  });
});
