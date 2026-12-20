import { describe, expect, it, vi } from "vitest";
import { defaultPorts } from "@/lib/server/coach-ports";

vi.mock("@/lib/server/constraints", () => ({ getProfile: vi.fn(async () => ({
  profile: { avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null },
  rev: 1, reviewRequired: false, reviewedAt: null,
})) }));
vi.mock("@/lib/server/dietary-profiles", () => ({ readAccountProfileSets: vi.fn(async () => ({
  stored: [{ profileId: "halal", source: "user_stated", confirmedAt: "2026-09-18T00:00:00.000Z", options: {},
    rules: [{ id: "halal::pork", profileId: "halal", facet: "pork", strength: "never",
      hardBasis: "religious", evidenceStrength: "user_rule", confirmation: "confirmed", expiresAt: null }] }],
  all: [],
})) }));

describe("defaultPorts().getConstraints", () => {
  it("carries the account's confirmed profile-rule facets, not just the constraint row", async () => {
    const client = {} as never;
    const constraints = await defaultPorts(client, client, () => "id-1", { tz: "UTC", date: "2026-09-20" })
      .getConstraints("u1") as { avoid_allergens: string[]; profileRules?: { items: readonly { facet: string }[] } };
    expect(constraints.avoid_allergens).toEqual(["peanut"]);
    expect(constraints.profileRules?.items.map((i) => i.facet)).toEqual(["pork"]);
  });
});
