import { afterEach, describe, expect, it, vi } from "vitest";
import { hydrateDietaryProfileProposal } from "@/lib/coach/blocks/hydrate-dietary-profile";
import { detectProfileCandidates } from "@/lib/coach/profile-detect";
import { proposeProfileFromMessage } from "@/lib/coach/profile-propose";
import { PROFILE_SYNONYMS } from "@/lib/coach/profile-synonyms.generated";
import { uiBlockSchema } from "@/lib/coach/ui-blocks";
import { catalogSummaries, profileSummary } from "@/lib/policy/profiles/catalog-summary";

afterEach(() => vi.unstubAllEnvs());

describe("profile detection, proposal, synonyms, and proposal hydration", () => {
  it.each([
    ["I'm vegan now, please keep that in mind", ["vegan"]],
    ["just so you know, I have a peanut allergy", ["allergy_peanut"]],
    ["I like leguminous vegetables", []],
    ["I want to eat healthy", []],
    ["", []],
    ["   ", []],
  ])("detectProfileCandidates(%j) -> %j", (text, expected) => expect(detectProfileCandidates(text)).toEqual(expected));

  it("handles case-insensitive and multi-profile detection without duplicates", () => {
    expect(detectProfileCandidates("I'M MUSLIM and need halal meals")).toContain("halal");
    const both = detectProfileCandidates("I'm vegan and also allergic to peanuts");
    expect(both).toContain("vegan"); expect(both).toContain("allergy_peanut");
    expect(new Set(both).size).toBe(both.length);
  });

  it("proposes profiles respecting CONDITION_PACKS_ENABLED and existing rows", () => {
    vi.stubEnv("CONDITION_PACKS_ENABLED", ""); expect(proposeProfileFromMessage("I have G6PD", [])).toBeNull();
    vi.stubEnv("CONDITION_PACKS_ENABLED", "1"); expect(proposeProfileFromMessage("I have G6PD", [])?.id).toBe("g6pd_deficiency");
    expect(proposeProfileFromMessage("I'm vegan now", [])?.id).toBe("vegan");
    expect(proposeProfileFromMessage("I'm vegan now", [{ profileId: "vegan" }])).toBeNull();
    expect(proposeProfileFromMessage("what's for dinner tonight?", [])).toBeNull();
    expect(["vegan", "allergy_peanut"]).toContain(proposeProfileFromMessage("I'm vegan and allergic to peanuts", [])?.id);
  });

  it("keeps PROFILE_SYNONYMS synced to catalog summaries with unique ids", () => {
    expect(PROFILE_SYNONYMS).toEqual(catalogSummaries().filter((p) => p.synonyms.length > 0)
      .map((p) => ({ id: p.id, synonyms: [...p.synonyms] })));
    const ids = PROFILE_SYNONYMS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("hydrates schema-valid dietary_profile_proposal blocks with capped do/dont", () => {
    const vegan = profileSummary("vegan")!;
    const blk = hydrateDietaryProfileProposal("blk1", vegan);
    expect(uiBlockSchema.safeParse(blk).success).toBe(true);
    expect(blk).toMatchObject({ profileId: "vegan", kind: "dietary_profile_proposal" });
    const peanut = profileSummary("allergy_peanut")!;
    expect(hydrateDietaryProfileProposal("blk2", peanut).items).toEqual(peanut.items);
    expect(hydrateDietaryProfileProposal("h", profileSummary("halal")!).requiresUserConfirmation).toBe(true);
    expect(hydrateDietaryProfileProposal("p", peanut).requiresUserConfirmation).toBe(false);
    const capped = hydrateDietaryProfileProposal("blk3", { ...vegan, do: ["a", "b", "c", "d", "e"], dont: ["x", "y", "z", "w"] });
    expect(capped.do.length).toBeLessThanOrEqual(3); expect(capped.dont.length).toBeLessThanOrEqual(3);
  });
});
