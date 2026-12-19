/** Phase 18 W8: bridge from account taste evidence to `pref-2` inputs (`lib/foods/world/taste-inputs.ts`). */
import { describe, expect, it } from "vitest";
import { deriveItem } from "@/lib/foods/universe/derive";
import { universePoolId } from "@/lib/foods/universe/food";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { priorFromRows, priorScores, type AccountPrior } from "@/lib/foods/universe/prior";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import { preferenceInputFor, type PoolFact, type TasteContext } from "@/lib/foods/world/taste-inputs";
import { foodKey } from "@/lib/meals/parts";
import { preferenceScores } from "@/lib/meals/preference";
import { tasteProfile, type EatenItem } from "@/lib/meals/taste";
import { identityOf } from "@/lib/meals/taste-identity";
import { UNIVERSE_PARTS } from "@/tests/helpers/open-snapshot";

const fact = (id: string): PoolFact => {
  const item = deriveItem(universeEntry(id)!)!;
  return { id: universePoolId(id), name: item.food.name, key: foodKey(item.food), universeId: id, refIds: [], favored: false };
};
const ctx = (over: Partial<TasteContext> = {}): TasteContext => ({
  profile: { m: 0, identities: [] }, identities: new Map(), dislikes: [], cuisines: [],
  prior: { prior: { status: "neutral", reason: "country_unset" }, cohort: "national" },
  universeParts: UNIVERSE_PARTS, graph: null, ...over,
});
const SALMON = "canned-salmon-pink";
const NEIGHBOURS = ["tilapia-cooked", "catfish-cooked", "cod-cooked", "sardines-canned-in-oil", "trout-cooked"];
const GRAPH: SubstituteGraph = {
  type: "substitute", version: "test", weights: { tax: 0.4, nutr: 0.25, ctx: 0.15, like: 0.15, comp: 0.05 }, absent: ["like", "comp"],
  edges: NEIGHBOURS.flatMap((n, i) => [{ from: SALMON, to: n, sub: 0.75 - i * 0.02 }, { from: n, to: SALMON, sub: 0.75 - i * 0.02 }]),
};

describe("universe taste inputs", () => {
  it("centres prior, scopes graph edges, unifies identities, isolates dislikes, and raises H/M/z", () => {
    const rows = Object.keys(UNIVERSE_PARTS).map((id, i) =>
      ({ cohort: "national", food_key: id, rate: 0.01 + (i % 17) / 40, n_eff: 100 }));
    const prior: AccountPrior = { prior: priorFromRows(rows), cohort: "national" };
    const expected = priorScores(prior.prior, "national", UNIVERSE_PARTS);
    const few = ["tuna-canned-in-water-light", "cod-cooked"].map(fact);
    for (const pool of [few, Object.keys(UNIVERSE_PARTS).slice(0, 120).map(fact).concat(few)]) {
      const inp = preferenceInputFor(pool, ctx({ prior }));
      for (const f of few) expect([f.key, inp.foods.find((r) => r.key === f.key)!.prior ?? 0]).toEqual([f.key, expected[f.universeId!]]);
    }
    const gPool = [SALMON, "tilapia-cooked", "cod-cooked"].map(fact);
    const salmon = preferenceInputFor(gPool, ctx({ graph: GRAPH })).foods.find((r) => r.key === fact(SALMON).key)!;
    expect(salmon.neighbours?.map((e) => e.key).sort()).toEqual([fact("cod-cooked").key, fact("tilapia-cooked").key].sort());
    expect(salmon.neighbours?.every((e) => e.sensory !== true)).toBe(true);
    const cid = identityOf({ foodDbId: "chicken-breast-roasted" })!;
    const own: PoolFact = { id: "11111111-1111-4111-8111-111111111111", name: "Grilled chicken (mine)",
      key: "grilled chicken (mine)", universeId: null, refIds: ["ref-own", "cat-501"], favored: true };
    const row = { key: cid.key, name: deriveItem(universeEntry("chicken-breast-roasted")!)!.food.name, h: 2.2, q: 1,
      days180: 4, episodes: 4, lastOn: "2026-10-05", provenance: { match: "universe" as const, estimated: false,
        sources: { log: 4, recipe: 0, tick: 0, mixed_dish: 0 }, collapsed: 0,
        choices: { swap_pick: 0, plan_add: 0, shopping_manual: 1 } } };
    for (const refIds of [new Set(["cat-501"]), new Set(["ref-own"])]) {
      const idMap = new Map([[cid.key, { refIds, favoredRefIds: new Set<string>(), universeId: "chicken-breast-roasted" }]]);
      const inp = preferenceInputFor([own], ctx({ profile: { m: 4, identities: [row] }, identities: idMap }));
      expect(inp.foods[0].signals).toMatchObject({ favored: true, eaten: 2.2, chosen: 1 });
    }
    const fish = [SALMON, ...NEIGHBOURS].map(fact);
    const plain = preferenceScores(preferenceInputFor(fish, ctx({ graph: GRAPH })));
    const disliked = preferenceScores(preferenceInputFor(fish, ctx({ graph: GRAPH, dislikes: ["t:strong_fish"] })));
    expect(disliked[fact(SALMON).key].base.z).toBeLessThan(plain[fact(SALMON).key].base.z);
    const untagged = NEIGHBOURS.filter((id) => !universeEntry(id)!.sensory.includes("strong_fish"));
    expect(untagged.length).toBeGreaterThanOrEqual(3);
    for (const id of untagged) { const k = fact(id).key; expect([k, disliked[k].base.z]).toEqual([k, plain[k].base.z]); }
    const tuna = ["tuna-canned-in-water-light", "tuna-canned-in-oil-light", "cod-cooked"].map(fact);
    expect(preferenceInputFor(tuna, ctx({ dislikes: ["f:tuna"] })).foods.filter((r) => r.signals?.disliked).map((r) => r.key).sort())
      .toEqual(tuna.filter((f) => f.key.startsWith("tuna")).map((f) => f.key).sort());
    const cod = identityOf({ foodDbId: "cod-cooked" })!;
    const eat = (localDate: string, slot: string): EatenItem => ({ localDate, slot, source: "log", identity: cod, grams: 150 });
    const before = [eat("2026-09-20", "meal-2"), eat("2026-09-28", "meal-3")];
    const prof = (items: EatenItem[]) => tasteProfile({ today: "2026-10-06", items, choices: [], admitted: new Set([cod.key]) });
    const [p0, p1] = [prof(before), prof([...before, eat("2026-10-05", "meal-3")])];
    expect(p1.identities.find((r) => r.key === cod.key)!.h).toBeGreaterThan(p0.identities.find((r) => r.key === cod.key)!.h);
    expect(p1.m).toBeGreaterThan(p0.m);
    const codPool = ["cod-cooked", "tilapia-cooked"].map(fact);
    const z = (p: typeof p0) => preferenceScores(preferenceInputFor(codPool, ctx({ profile: p })))[fact("cod-cooked").key].base.z;
    expect(z(p1)).toBeGreaterThan(z(p0)); expect(preferenceInputFor(codPool, ctx({ profile: p1 })).episodes).toBe(p1.m);
  });
});
