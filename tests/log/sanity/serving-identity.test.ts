import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { typicalServingSuggestion } from "@/lib/log/serving-identity";

const tbsp = { id: 1, description: "1 tbsp", gramWeight: 15, isDefault: false };
describe("typical serving", () => {
  it("returns only a valid catalog default", () => {
    expect(typicalServingSuggestion([tbsp, { id: 2, description: "1 cup", gramWeight: 234, isDefault: true }]))
      .toEqual({ portionId: "2", label: "1 cup", grams: 234 });
    expect([
      typicalServingSuggestion([tbsp]),
      typicalServingSuggestion([{ id: 2, description: " ", gramWeight: 15, isDefault: true }]),
      typicalServingSuggestion([{ id: 2, description: "1 cup", gramWeight: 0, isDefault: true }]),
    ]).toEqual([null, null, null]);
  });
});
