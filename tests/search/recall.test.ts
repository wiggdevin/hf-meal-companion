import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { gateDecision, relevanceMetrics, TOP1_GATE, TOP3_GATE, type LabelledQuery, type Runs } from "@/lib/search/eval";
import { combine, featuresFromRow } from "@/lib/search/features";
import { expandQuery } from "@/lib/search/query";
import type { FoodSearchHit } from "@/lib/server/catalog";
import { anonClient, ensureUser, HAS_BRANCH, userClient } from "../helpers/supabase";
import { execFileSync } from "node:child_process";
import { loadLabelledQueries, searchCatalog } from "./_helpers";
const runLoadSynonyms = (): void => {
  execFileSync("pnpm", ["exec", "tsx", "scripts/load-synonyms.ts"], { encoding: "utf8", env: { ...process.env,
    SUPABASE_URL: process.env.SUPABASE_TEST_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_TEST_SERVICE_ROLE_KEY } });
};
import { sql } from "./fixtures";
import { type Hit, HAS_SQL, MISS_QUERIES, RUN_CATALOG, synonymMap } from "./recall-shared";

describe.skipIf(!RUN_CATALOG)("recall after Lane O and SQL/TS parity", () => {
  let client: SupabaseClient;
  let labels: LabelledQuery[];
  const hits = new Map<string, Hit[]>();
  beforeAll(async () => {
    runLoadSynonyms();
    client = await userClient(await ensureUser("a"));
    labels = await loadLabelledQueries(client);
    for (const l of labels) hits.set(l.q, await searchCatalog<Hit>(client, l.q));
  }, 180_000);
  const rankOf = (l: LabelledQuery) => (hits.get(l.q) ?? []).findIndex((h) => String(h.catalog_food_id) === l.sourceId);

  it("reaches all 14 misses inside top 25, logs ranks, and preserves all 47 top-3 queries", () => {
    const still: string[] = [];
    for (const q of MISS_QUERIES) {
      const l = labels.find((x) => x.q === q);
      expect(l && l.sourceId.length > 0, `"${q}" missing or unresolved`).toBe(true);
      const rank = rankOf(l!);
      console.log(`  ${q}: rank ${rank + 1} of ${(hits.get(q) ?? []).length}`);
      if (rank < 0) still.push(q);
    }
    const resolved = labels.filter((l) => l.sourceId.length > 0 && !MISS_QUERIES.includes(l.q));
    const lost = resolved.filter((l) => { const at = rankOf(l); return at < 0 || at >= 3; })
      .map((l) => `${l.q} (rank ${rankOf(l) + 1})`);
    expect([still, MISS_QUERIES.length, resolved.length, lost]).toEqual([[], 14, 47, []]);
  });
  it("expands every labelled query identically in SQL and TS and reproduces scores", async () => {
    const map = synonymMap();
    for (const { q } of labels) {
      expect(sql(`select public.catalog_expand_query('${q.replace(/'/g, "''")}')`)).toBe(expandQuery(q, map));
    }
    for (const q of ["canned albacore", "eggs", "white rice", "rotisserie chicken", "chkn brst"]) {
      const rows = await searchCatalog<Hit>(client, q);
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(combine(featuresFromRow(r))).toBeCloseTo(Number(r.score), 4);
    }
  }, 30_000);
});
describe.skipIf(!(HAS_BRANCH && process.env.CATALOG_ACTIVE === "1"))("labelled relevance", () => {
  let labels: LabelledQuery[];
  const runs: Runs = [];
  beforeAll(async () => {
    const client = await userClient(await ensureUser("a"));
    labels = await loadLabelledQueries(client);
    for (const l of labels) {
      runs.push((await searchCatalog(client, l.q)).map((r) => ({
        catalogFoodId: r.catalog_food_id, revisionId: r.revision_id, description: r.description, brand: r.brand,
        source: r.source, qualityClass: r.quality_class, qualityFlags: r.quality_flags ?? [], prepState: r.prep_state,
        score: Number(r.score), prefStatus: r.pref_status }) as unknown as FoodSearchHit));
    }
  }, 120_000);
  it(`carries >= 60 resolved queries and reaches top-1 >= ${TOP1_GATE * 100}% / top-3 >= ${TOP3_GATE * 100}%`, () => {
    const m = relevanceMetrics(labels, runs);
    const decision = gateDecision({ top1: m.top1, top3: m.top3 });
    if (!decision.pass) console.log("misses:", m.misses.map((x) => x.q).join(", "));
    expect([m.n >= 60, decision.reasons]).toEqual([true, []]);
  });
});
describe.skipIf(!HAS_SQL)("catalog_synonyms through PostgREST", () => {
  it("lets signed-in users read, refuses writes, and hides rows from anon", async () => {
    const c = await userClient(await ensureUser("a"));
    const read = await c.from("catalog_synonyms").select("term, expansion").limit(5);
    const [ins, upd, del, anon] = await Promise.all([
      c.from("catalog_synonyms").insert({ term: "hax", expansion: "hax" }),
      c.from("catalog_synonyms").update({ expansion: "hax" }).eq("term", "albacore"),
      c.from("catalog_synonyms").delete().eq("term", "albacore"),
      anonClient().from("catalog_synonyms").select("term").limit(1),
    ]);
    expect([read.error, (read.data ?? []).length > 0, ins.error !== null, upd.error !== null, del.error !== null,
      sql(`select expansion from public.catalog_synonyms where term = 'albacore'`), anon.error !== null, anon.data ?? []])
      .toEqual([null, true, true, true, true, "tuna white", true, []]);
  });
});
