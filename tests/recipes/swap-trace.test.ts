/**
 * Sol review (trace hypothesis): `loadSubstituteGraph` reads the graph from disk at run time, which
 * the build's file tracer cannot see. Without this include the deployed swap route reads no graph and
 * silently drops the D11 graph order.
 */
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

// The config reads git for the dev banner; the test needs only the trace map.
vi.mock("@/lib/dev/freshness", () => ({ readFreshness: () => null }));

describe("the swap route's build trace", () => {
  it("includes the substitute-graph artifact, and the file exists", async () => {
    const { default: config } = await import("@/next.config");
    const includes = config.outputFileTracingIncludes?.["/api/recipes/[id]/swaps"] ?? [];
    expect(includes).toContain("./lib/foods/universe/artifacts/substitute-graph.json");
    expect(existsSync("lib/foods/universe/artifacts/substitute-graph.json")).toBe(true);
  });
});
