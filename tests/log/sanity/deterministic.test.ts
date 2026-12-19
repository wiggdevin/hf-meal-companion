import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { deterministicSanity } from "@/lib/log/sanity";

const check = (g: number | null, kcal: number | null) =>
  deterministicSanity({ itemId: "item-1", food: { name: "Rice" }, amounts: { gramsPerServing: g, kcalPerServing: kcal } });

describe("deterministic per-serving sanity", () => {
  it("enforces tiny, implausible, and invalid boundaries", () => {
    expect(check(1.99, 10)).toMatchObject({ sanityStatus: "warn", warnings: [{ kind: "portion", level: "tiny" }] });
    expect(check(2_000, 200).warnings).toContainEqual(expect.objectContaining(
      { level: "implausible", message: expect.stringContaining("2,000 g") }));
    expect(check(100, 3_000).warnings).toContainEqual(expect.objectContaining(
      { level: "implausible", message: expect.stringContaining("3,000 kcal") }));
    for (const [g, kcal] of [[2, 10], [1_999.99, 2_999.99], [null, null], [Number.NaN, Number.POSITIVE_INFINITY]]) {
      expect(check(g, kcal)).toEqual({ sanityStatus: "pending", warnings: [] });
    }
  });
});
