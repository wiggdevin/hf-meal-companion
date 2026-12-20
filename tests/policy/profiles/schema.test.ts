import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { validateDietaryProfilesDocument as validate } from "@/lib/policy/profiles/schema";
import { makeRawProfile } from "./_helpers";

const minimalDoc = () => ({
  version: "0.1.0-draft", date: "2026-09-23",
  profiles: [makeRawProfile({
    id: "allergy_milk", label: "Milk allergy", category: "allergy_intolerance", hard_avoid_facets: ["contains_dairy"],
    requires_user_confirmation: false, clinician_note: false, evidence: { strength: "regulatory", note: "FALCPA" },
    citations: [{ id: "fda_allergens", ref: "FDA", url: "https://example.com" }],
    hard_basis: "allergy", jev_design: "floor rule", existing_facets_used: ["contains_dairy"],
  })],
  new_facets: [], sources: { fda_allergens: { ref: "FDA", url: "https://example.com" } },
  ambiguous_phrases: { _rule: "n/a" }, existing_facet_fixes: [],
});

describe("dietary profiles document schema (§9 R5, build-time)", () => {
  it("validates the committed research JSON, rejects dangling/malformed refs, and accepts annotations", () => {
    const res = validate(JSON.parse(readFileSync("docs/research/dietary-profiles.draft.json", "utf8")));
    if (!res.valid) throw new Error(res.issues.map((i) => `${i.path}: ${i.message}`).join("\n"));
    expect(res.data.profiles).toHaveLength(124);
    expect(res.data.new_facets).toHaveLength(71);

    for (const [mutate, msg] of [
      [(d: ReturnType<typeof minimalDoc>) => { d.profiles[0].hard_avoid_facets = ["not_a_real_facet"]; }, "not_a_real_facet"],
      [(d: ReturnType<typeof minimalDoc>) => {
        d.profiles[0].citations = [{ id: "no_such_source", ref: "x", url: "https://example.com" }];
      }, "no_such_source"],
      [(d: ReturnType<typeof minimalDoc>) => { d.profiles[0].conflicts = ["not_a_profile (note)"]; }, "not_a_profile"],
      [(d: ReturnType<typeof minimalDoc>) => { delete (d.profiles[0] as Record<string, unknown>).hard_basis; }, undefined],
    ] as const) {
      const doc = minimalDoc();
      mutate(doc);
      const r = validate(doc);
      expect(r.valid).toBe(false);
      if (!r.valid && msg) expect(r.issues.some((i) => i.message.includes(msg))).toBe(true);
      if (!r.valid && msg === "not_a_real_facet") {
        expect(r.issues.some((i) => i.path === "profiles[0:allergy_milk].hard_avoid_facets")).toBe(true);
      }
    }
    const ok = minimalDoc();
    ok.profiles[0].conflicts = ["allergy_milk (self-note)"];
    ok.profiles[0].hard_avoid_facets = ["contains_allergen:mustard", "contains_ingredient:vinegar"];
    expect(validate(ok).valid).toBe(true);
  });
});
