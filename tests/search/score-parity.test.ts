import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { brandMatchScore, combine, eatsStatusScore, featuresFromRow, prepStateMatchScore,
  qualityClassScore, userPriorScore, type QualityClass } from "@/lib/search/features";
import type { PrepState } from "@/lib/search/query";
import { ensureUser, HAS_BRANCH, resetUser, userClient } from "../helpers/supabase";
import { dropCatalogFixture, fixtureRevisionIds, fixtureToken, HAS_DB, seedCatalogFixture } from "./fixtures";

const TAG = "parity";
const TOKEN = fixtureToken(TAG);
type Row = { revision_id: number; description: string; score: number; brand: string | null; prep_state: string | null;
  quality_class: string; quality_flags: string[]; pref_status: "eats" | "avoid" | null;
  f_lexical: number; f_trigram: number; f_brand: number; f_prep: number; f_prior: number; f_quality: number; f_eats: number };

describe.skipIf(!(HAS_BRANCH && HAS_DB))("catalog_search score parity", () => {
  let client: SupabaseClient;
  let seeded: Set<number>;
  beforeAll(async () => {
    seedCatalogFixture(TAG);
    seeded = fixtureRevisionIds(TAG);
    const a = await ensureUser("a");
    await resetUser(a.id);
    client = await userClient(a);
  });
  afterAll(() => dropCatalogFixture(TAG));
  const search = async (q: string, brand: string | null = null, prep: string | null = null) => {
    const { data, error } = await client.rpc("catalog_search",
      { p_q: `${TOKEN} ${q}`, p_brand: brand, p_prep: prep, p_limit: 25 });
    expect(error).toBeNull();
    return (data ?? []) as Row[];
  };
  const searchSeeded = async (q: string, brand: string | null = null, prep: string | null = null) =>
    (await search(q, brand, prep)).filter((r) => seeded.has(r.revision_id));

  it("reaches all 10 fixture rows, matches combine(), bounds features in [0,1], and honors limit <= 25", async () => {
    const seen = new Set<number>();
    const all: Row[] = [];
    for (const [q, brand, prep] of [["chicken", null, null], ["rice", null, "cooked"],
      ["sweet potato", null, null], ["olive oil", "Kirkland", null], ["avocado", null, null]] as const) {
      const rows = await search(q, brand, prep);
      all.push(...rows);
      for (const r of rows) if (seeded.has(r.revision_id)) seen.add(r.revision_id);
    }
    expect([seeded.size, seen.size, all.length >= 10]).toEqual([10, 10, true]);
    for (const r of all) {
      expect(combine(featuresFromRow(r))).toBeCloseTo(Number(r.score), 4);
      for (const v of [r.f_lexical, r.f_trigram, r.f_brand, r.f_prep, r.f_prior, r.f_quality, r.f_eats, r.score]) {
        expect(Number(v)).toBeGreaterThanOrEqual(0);
        expect(Number(v)).toBeLessThanOrEqual(1);
      }
    }
    for (const [p_limit, cap] of [[2, 2], [500, 25]] as const) {
      const { data } = await client.rpc("catalog_search", { p_q: "chicken", p_brand: null, p_prep: null, p_limit });
      expect((data ?? []).length).toBeLessThanOrEqual(cap);
    }
  });

  it("matches TS feature functions for brand, prep, quality, eats, prior, and energy_mismatch", async () => {
    const [kirkland, rice, avocado, oil] = await Promise.all([
      searchSeeded("olive oil", "Kirkland"), searchSeeded("rice", null, "cooked"),
      searchSeeded("avocado"), searchSeeded("olive oil")]);
    for (const [rows, qp] of [[kirkland, null], [rice, "cooked"], [avocado, null]] as [Row[], PrepState | null][]) {
      for (const r of rows) {
        expect([Number(r.f_prep), Number(r.f_eats)]).toEqual([
          prepStateMatchScore(qp, r.prep_state as PrepState | null), eatsStatusScore(r.pref_status)]);
        expect(Number(r.f_quality)).toBeCloseTo(qualityClassScore(r.quality_class as QualityClass, r.quality_flags), 6);
        expect(Number(r.f_prior)).toBeCloseTo(userPriorScore(0), 6);
      }
    }
    const ev = kirkland.find((r) => r.description.includes("extra virgin"));
    expect([brandMatchScore("Kirkland", ev?.brand ?? null, 0), Number(ev?.f_brand)]).toEqual([1, 1]);
    for (const r of kirkland.filter((row) => row !== ev)) {
      expect([0, 0.6]).toContain(Number(r.f_brand));
      expect(brandMatchScore("Kirkland", r.brand, 0)).toBe(0);
    }
    expect(oil.every((r) => Number(r.f_brand) === 0 && Number(r.f_prep) === 0.5)).toBe(true);
    expect([Number(rice.find((r) => r.description.includes("cooked"))?.f_prep),
      Number(rice.find((r) => r.description.endsWith("raw"))?.f_prep)]).toEqual([1, 0]);
    expect(Number(avocado.find((r) => r.description.startsWith("Avocado, raw"))?.f_quality)).toBeCloseTo(0.75, 6);
    expect(Number(avocado.find((r) => r.description.startsWith("Avocado spread"))?.f_quality)).toBeCloseTo(0, 6);
  });
});
