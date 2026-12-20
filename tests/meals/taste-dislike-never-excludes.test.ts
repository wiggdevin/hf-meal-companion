// Phase 18 W5b acceptance 5: a confirmed taste dislike lowers rank only; the food stays admitted.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { rankAdmitted } from "@/lib/foods/world/admission";
import { SENSORY_TAGS } from "@/lib/profile/taste";
import { fakeDb } from "@/tests/helpers/occasion-fake-db";
import { A, eatsEvidence, worldTables } from "@/tests/helpers/world-fixtures";
const evidence = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("@/lib/coach/suggest-policy", async (original) => ({
  ...(await original<typeof import("@/lib/coach/suggest-policy")>()), loadSuggestionEvidence: async () => evidence.answer }));
const { candidateFoods } = await import("@/lib/server/candidate-foods");
beforeEach(() => { evidence.answer = eatsEvidence(); vi.stubEnv("OPEN_WORLD_ENABLED", "1"); vi.stubEnv("OPEN_WORLD_USER_IDS", "*"); });
const FAMILIES = [...new Set(UNIVERSE.map((e) => baseFoodName(dbFood(e.id)?.name ?? "")))].filter(Boolean);
const EVERYTHING = { dislikes: [...FAMILIES.map((f) => `f:${f}`), ...SENSORY_TAGS.map((t) => `t:${t}`)] };
const admitted = async (world: "open" | "closed", taste?: object) => {
  const tables = worldTables({ world }); if (taste) tables.user_settings[0].diet_prefs = { flags: [], taste };
  const r = await candidateFoods(fakeDb(tables).client, A);
  return { refs: r.admittedRefIds, universe: r.admittedUniverseIds, excluded: r.excluded };
};
describe("a taste dislike never excludes (acceptance 5)", () => {
  it("admits identical foods with every family/tag disliked and only reorders ranked ids", async () => {
    for (const w of ["closed", "open"] as const) expect(await admitted(w, EVERYTHING)).toEqual(await admitted(w));
    const open = await admitted("open", EVERYTHING), ids = ["okra-cooked", "salmon-wild-sockeye-cooked", "white-rice-cooked"];
    const ranked = rankAdmitted(ids, Object.fromEntries(ids.map((id) => [id, id === "okra-cooked" ? 0.5 : 1])));
    expect([open.universe.length > 100, open.universe.includes("chicken-breast-roasted"), ranked.at(-1), [...ranked].sort()])
      .toEqual([true, true, "okra-cooked", [...ids].sort()]);
  });
});
