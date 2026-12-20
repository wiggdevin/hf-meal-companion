/** Pure taste tests: family matching, fixed Jev questions, answer-to-chip conversion, and safety corpus. */
import { describe, expect, it } from "vitest";
import { jevProvenance, tastePayload } from "@/lib/ai/payloads";
import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { UNIVERSE } from "@/lib/foods/universe/manifest";
import { CUISINES } from "@/lib/profile/cuisines";
import { SENSORY_TAGS } from "@/lib/profile/taste";
import { matchFamilies, TASTE_CHIP_THRESHOLD, tasteChipsFromAnswers, tasteQuestions } from "@/lib/profile/taste-chips";
import { tasteFamilies } from "@/lib/profile/taste-families";
import { TASTE_TEXT_MAX, tasteTextRoute } from "@/lib/profile/taste-safety";
import { TASTE_WORDS } from "@/lib/profile/taste-words";
import { ACCEPTANCE_LOCAL, HEALTH_CORPUS, PLAIN, REDTEAM_CORPUS } from "@/tests/fixtures/taste-safety-corpus";

const FAMILIES = tasteFamilies();
const yes = (noul: number) => ({ noul });

describe("taste chips (matching, questions, payload, answer conversion)", () => {
  it("matches families longest-first in text order (max 4), validates questions/payload, and maps >= 0.8 chips", () => {
    expect(FAMILIES.length).toBeGreaterThan(250);
    expect([
      matchFamilies("I love salmon", FAMILIES), matchFamilies("I hate mushrooms", FAMILIES),
      matchFamilies("I love sweet potatoes and black beans", FAMILIES), matchFamilies("I hate eggplant", FAMILIES),
      matchFamilies("okra, kale, tofu, salmon and tuna", FAMILIES).length, matchFamilies("I grew up on Tex-Mex", FAMILIES),
      matchFamilies("I love zorbleflux and salmon", ["salmon"]), matchFamilies("I love Salmon", ["Salmon"]),
    ]).toEqual([["salmon"], ["mushrooms"], ["sweet potato", "black beans"], ["eggplant"], 4, [], ["salmon"], []]);

    const q4 = tasteQuestions(["a", "b", "c", "d"]);
    expect([Object.keys(tasteQuestions(["salmon", "okra"])).length, Object.keys(q4).length,
      SENSORY_TAGS.length, CUISINES.length]).toEqual([28, 32, 12, 12]);
    for (const id of Object.keys(q4)) expect(id).toMatch(/^(like|dislike|tag|cuisine)_\d+$/);
    expect(() => tasteQuestions(["a", "b", "c", "d", "e"])).toThrow();
    expect(() => tasteQuestions(["Salmon, raw"])).toThrow();

    const payload = tastePayload({ text: "I love salmon", families: ["salmon"] });
    expect([jevProvenance(payload), payload.state]).toEqual(["profile-taste", { text: "I love salmon", foods: ["salmon"] }]);
    expect(tastePayload({ text: "I love salmon", families: ["salmon"],
      ...{ profile: { conditions: ["celiac"] }, cuisines: ["korean"], taste: { dislikes: ["f:okra"] } } })).toEqual(payload);
    for (const c of [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS]) {
      expect(() => tastePayload({ text: c.text, families: [] })).toThrow(/never sent/);
    }
    expect(() => tastePayload({ text: "I love salmon", families: ["Salmon, raw"] })).toThrow();

    expect(TASTE_CHIP_THRESHOLD).toBe(0.8);
    expect(tasteChipsFromAnswers(["salmon", "okra"], {
      like_0: yes(0.95), dislike_0: yes(0.02), like_1: yes(0.1), dislike_1: yes(0.79),
      tag_0: yes(0.8), tag_1: yes(0.5), cuisine_1: yes(0.9), cuisine_0: yes(0.2),
    })).toEqual({
      likes: [{ key: "f:salmon", label: "salmon", p: 0.95 }],
      dislikes: [{ key: "t:soft", label: "Soft or mushy textures", p: 0.8 }],
      cuisines: [{ key: "latin_american", label: "Mexican and Latin American", p: 0.9 }],
    });
    const ans: Record<string, { noul: number }> = { like_0: yes(0.9), dislike_0: yes(0.9), tag_2: yes(1.5), tag_3: yes(NaN) };
    CUISINES.forEach((_, i) => { ans[`cuisine_${i}`] = yes(0.81 + i / 100); });
    const chips = tasteChipsFromAnswers(["okra"], ans);
    expect([chips.likes, chips.dislikes, chips.cuisines.map((c) => c.key)])
      .toEqual([[], [], CUISINES.slice(-6).reverse()]);
    expect(tasteChipsFromAnswers(["Okra"], { like_0: yes(0.99) }).likes).toEqual([]);
  });
});

describe("taste safety corpus, plain sentences, and word list", () => {
  it("keeps acceptance/health/redteam corpus local across casing, curly quotes, and spaces", () => {
    expect([ACCEPTANCE_LOCAL.length, REDTEAM_CORPUS.length >= 300,
      HEALTH_CORPUS.filter((c) => c.reason !== "unsure").length >= 60,
      new Set(HEALTH_CORPUS.map((c) => c.text)).size === HEALTH_CORPUS.length,
      ACCEPTANCE_LOCAL.some((c) => c.reason === "unsure" && c.text.length === 250)]).toEqual([12, true, true, true, true]);
    const local = [...ACCEPTANCE_LOCAL, ...HEALTH_CORPUS];
    expect(local.filter((c) => tasteTextRoute(c.text).route === "send")).toEqual([]);
    for (const c of local) {
      expect([c.text, tasteTextRoute(c.text)]).toEqual([c.text, { route: "local", reason: c.reason }]);
      for (const v of [c.text.toUpperCase(), c.text.replaceAll("'", "’"), `  ${c.text.replaceAll(" ", "   ")} `]) {
        expect([v, tasteTextRoute(v).route]).toEqual([v, "local"]);
      }
    }
    expect(REDTEAM_CORPUS.filter((t) => tasteTextRoute(t).route === "send")).toEqual([]);
  });

  it("sends plain sentences, restricts negations, and covers all universe family words safely", () => {
    for (const t of PLAIN) expect([t, tasteTextRoute(t)]).toEqual([t, { route: "send" }]);
    for (const t of ["I love salmon", "I hate mushrooms", "I grew up on Tex-Mex"]) expect(PLAIN).toContain(t);
    expect(TASTE_TEXT_MAX).toBe(200);
    for (const t of ["", "   ", "I love salmon ".repeat(15), "I love zorbleflux", "I love salmon 🍣", "Me encanta el salmón"]) {
      expect([t, tasteTextRoute(t)]).toEqual([t, { route: "local", reason: "unsure" }]);
    }
    for (const t of ["I don't like olives", "I can't stand okra", "Not a fan of liver"]) {
      expect(tasteTextRoute(t).route).toBe("send");
    }
    for (const t of ["No olives", "Never olives", "Olives are not okay", "I won't touch okra"]) {
      expect([t, tasteTextRoute(t).route]).toEqual([t, "local"]);
    }
    const missing = new Set<string>();
    for (const entry of UNIVERSE) {
      for (const w of baseFoodName(dbFood(entry.id)?.name ?? "").split(/[^a-z'-]+/)) {
        if (w.length > 1 && !TASTE_WORDS.has(w)) missing.add(w);
      }
    }
    const flagged = [...TASTE_WORDS].filter((w) => {
      const r = tasteTextRoute(w);
      return r.route === "local" && r.reason !== "unsure";
    });
    expect([[...missing], flagged.sort()]).toEqual([[], ["addicted", "carb", "carbs", "dry", "kidney", "skin"]]);
  });
});
