import path from "node:path";
import { describe, expect, it } from "vitest";
import { ARTIFACT_DIR, GRAPH_FILE, MANIFEST_FILE } from "@/lib/foods/universe/prior";
import { parseManifest, parseSubstituteGraph } from "@/lib/foods/universe/artifact-schema";
import { MAX_NEIGHBOURS, neighboursOf, substituteScore } from "@/lib/foods/universe/substitutes";
import { readJson, UNIVERSE_BY_ID } from "./_priors_helpers";

const raw = readJson(path.join(ARTIFACT_DIR, GRAPH_FILE));
const graph = parseSubstituteGraph(raw, new Set(UNIVERSE_BY_ID.keys()))!;
describe("the substitute graph", () => {
  it("parses strictly, keeps withheld terms absent, recomputes scores, carries FNDDS ctx, and enforces bounds", () => {
    expect([graph !== null, graph.type, graph.edges.length > UNIVERSE_BY_ID.size]).toEqual([true, "substitute", true]);
    expect([...graph.absent].sort()).toEqual(["comp", "like"]);
    for (const e of graph.edges) {
      expect([e.like ?? e.comp, e.sub, e.sub <= 0.8]).toEqual([undefined, substituteScore({ tax: e.tax, nutr: e.nutr, ctx: e.ctx }), true]);
      expect(UNIVERSE_BY_ID.get(e.from)!.parts.some((p) => UNIVERSE_BY_ID.get(e.to)!.parts.includes(p))).toBe(true);
    }
    const withCtx = graph.edges.filter((e) => e.ctx !== undefined);
    expect(withCtx.length).toBeGreaterThan(500);
    for (const e of withCtx) expect(e.ctx).toBeGreaterThan(0);
    const manifest = parseManifest(readJson(path.join(ARTIFACT_DIR, MANIFEST_FILE)))!;
    expect(manifest.graph.terms.ctx).toEqual({ sources: ["fndds-2021-2023"], licences: ["cc0-1.0"] });
    expect(manifest.sources.find((s) => s.id === "fndds-2021-2023")?.licence).toBe("cc0-1.0");
    expect(manifest.graph.context.dishes).toBeGreaterThan(1000);
    expect(neighboursOf(graph, "black-beans-cooked").find((e) => e.to === "pinto-beans-cooked")?.ctx).toBeGreaterThan(0.5);
    for (const key of UNIVERSE_BY_ID.keys()) expect(neighboursOf(graph, key).length).toBeLessThanOrEqual(MAX_NEIGHBOURS);
    expect(neighboursOf(graph, "bison-cooked").some((e) => /lamb|beef|steak|goat|veal/.test(e.to))).toBe(true);
    expect(parseSubstituteGraph({ ...raw, respondents: [{ id: 1 }] })).toBeNull();
    expect(parseSubstituteGraph({ ...raw, edges: [{ ...raw.edges[0], cooccur: 0.3 }] })).toBeNull();
    expect(parseSubstituteGraph({ ...raw, edges: Array.from({ length: 9 }, (_, i) =>
      ({ from: "a", to: `b${i}`, sub: 0.3, tax: 0.5, nutr: 0.4 })) })).toBeNull();
  });
});
