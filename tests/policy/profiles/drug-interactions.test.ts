import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import {
  BISPHOSPHONATE_TIMING, bisphosphonateCard, MAOI_TYRAMINE_LISTS, maoiTyramineFinding as maoi,
  medicationFoodFinding, medicationTimingCard,
} from "@/lib/policy/profiles/drug-interactions";
import { buildProfileInstance } from "@/lib/policy/profiles/loader";

const SOURCES = (JSON.parse(readFileSync("docs/research/dietary-profiles.draft.json", "utf8")) as {
  sources: Record<string, unknown>;
}).sources;

describe("MAOI tyramine lists and bisphosphonate timing (§9 R6)", () => {
  it("validates per-drug MAOI lists, bisphosphonate cards, citations, and instance wiring", () => {
    for (const f of ["aged cheese", "pickled herring", "wine", "liver", "yeast extract", "dry sausage", "fava pods", "yogurt"]) {
      expect(maoi("phenelzine", `Contains ${f}`).outcome, f).toBe("present");
    }
    for (const f of ["sauerkraut", "soy sauce", "fermented soy", "cured meat", "tap beer", "red wine"]) {
      expect(maoi("tranylcypromine", `Contains ${f}`).outcome, f).toBe("present");
    }
    expect(MAOI_TYRAMINE_LISTS.phenelzine.keywords).not.toEqual(MAOI_TYRAMINE_LISTS.tranylcypromine.keywords);
    for (const [d, t, exp] of [
      ["phenelzine", "sauerkraut", "unknown"], ["tranylcypromine", "sauerkraut", "present"],
      ["phenelzine", "red wine vinaigrette", "present"], ["tranylcypromine", "beer batter", "present"],
      ["isocarboxazid", "aged cheese", "unknown"], ["unknown", "aged cheese", "unknown"],
      ["phenelzine", null, "unknown"], ["phenelzine", "", "unknown"],
    ] as const) expect(maoi(d, t).outcome, `${d}:${t}`).toBe(exp);
    expect(SOURCES[MAOI_TYRAMINE_LISTS.phenelzine.citation]).toBeDefined();
    expect(SOURCES[MAOI_TYRAMINE_LISTS.tranylcypromine.citation]).toBeDefined();

    const texts = Object.values(BISPHOSPHONATE_TIMING).map((t) => t.instructions);
    expect(new Set(texts).size).toBe(texts.length);
    for (const t of Object.values(BISPHOSPHONATE_TIMING)) expect(SOURCES[t.citation], t.citation).toBeDefined();
    const atelvia = bisphosphonateCard("risedronate_delayed_release_atelvia");
    expect(atelvia).toMatchObject({ known: true, timing: { separateFrom: ["calcium", "antacids", "iron"] } });
    if (atelvia.known) for (const w of ["calcium", "antacids", "iron", "after breakfast"]) {
      expect(atelvia.timing.instructions).toContain(w);
    }
    const ir = bisphosphonateCard("risedronate_immediate_release");
    expect(ir).toMatchObject({ known: true, timing: { separateFrom: [] } });
    if (ir.known) expect(ir.timing.instructions).toContain("before your first food");
    expect(bisphosphonateCard("risedronate_unspecified"))
      .toEqual({ known: false, text: "No timing advice until the exact product is known" });

    const built = (id: string, drug?: string) => buildProfileInstance(profileDefinition(id)!, {
      source: "user_stated", confirmedAt: "2026-09-24T00:00:00Z", ...(drug ? { drug } : {}),
    });
    expect(medicationTimingCard(built("bisphosphonate", "risedronate_delayed_release_atelvia")))
      .toMatchObject({ known: true, timing: { separateFrom: ["calcium", "antacids", "iron"] } });
    expect(medicationTimingCard(built("bisphosphonate")))
      .toEqual({ known: false, text: "No timing advice until the exact product is known" });
    for (const d of ["risedronate", "toString"]) {
      expect(medicationTimingCard(built("bisphosphonate", d))).toMatchObject({ known: false });
    }
    expect(medicationFoodFinding(built("maoi", "phenelzine"), "plain yogurt")?.outcome).toBe("present");
    expect(medicationFoodFinding(built("maoi", "tranylcypromine"), "plain yogurt")?.outcome).toBe("unknown");
    expect(medicationFoodFinding(built("maoi", "constructor"), "aged cheese")?.outcome).toBe("unknown");
    expect(medicationFoodFinding(built("maoi"), "aged cheese"))
      .toEqual({ outcome: "unknown", text: "Unknown MAOI — check with your pharmacist" });
    expect(medicationTimingCard(built("kosher"))).toBeNull();
    expect(medicationFoodFinding(built("kosher"), "aged cheese")).toBeNull();
  });
});
