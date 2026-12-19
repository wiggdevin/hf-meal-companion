import { describe, expect, it } from "vitest";
import {
  CARD_AMOUNT, CARD_BODY, CARD_EYEBROW, CARD_META, CARD_SECTION, CARD_STEP, CARD_SUMMARY, MEAL_TITLE, ROLE_PX,
} from "@/lib/design/meal-type";
import { readText } from "./_helpers";

/** KIT §14: one type hierarchy for every meal card. */
const STEPS = new Set([12, 14, 16, 20, 28, 40, 64]);
const PX: Record<string, number> = { "text-tiny": 12, "text-caption": 14, "text-body": 16, "text-heading-sm": 20, "text-heading": 28 };
const OTHER_ROLES = [CARD_SECTION, CARD_SUMMARY, CARD_BODY, CARD_AMOUNT, CARD_META, CARD_EYEBROW, CARD_STEP];
const sizeOf = (classes: string) => {
  const hit = classes.split(/\s+/).find((name) => name in PX);
  if (!hit) throw new Error(`no size utility in "${classes}"`);
  return PX[hit];
};
const CARDS = [
  "components/recipes-hub/SuggestionCard.tsx", "components/RecipeResultCard.tsx", "components/RecipeDetails.tsx",
  "components/SlotCardDetail.tsx", "components/plan/IdeaCard.tsx", "components/plan/PhotoResult.tsx",
  "components/plan/DocumentPlan.tsx", "components/LoggedExtras.tsx", "components/CoachComposedCard.tsx",
];

describe("the meal-card roles", () => {
  it("keep title > section > summary and body > meta at every density", () => {
    for (const d of ["hero", "standard", "compact"] as const) {
      const title = sizeOf(MEAL_TITLE[d]);
      expect(title).toBe(ROLE_PX.title[d]);
      if (d !== "compact") expect(title).toBeGreaterThan(sizeOf(CARD_SECTION));
      expect(title).toBeGreaterThan(sizeOf(CARD_BODY));
    }
    expect(sizeOf(CARD_SECTION)).toBeGreaterThan(sizeOf(CARD_BODY));
    expect(sizeOf(CARD_SECTION)).toBeGreaterThan(sizeOf(CARD_SUMMARY));
    expect(sizeOf(CARD_BODY)).toBeGreaterThan(sizeOf(CARD_META));
  });
  it("use only the seven steps and nothing under 12 px", () => {
    for (const role of [...Object.values(MEAL_TITLE), ...OTHER_ROLES]) {
      expect(STEPS.has(sizeOf(role))).toBe(true);
      expect(sizeOf(role)).toBeGreaterThanOrEqual(12);
    }
  });
  it("set titles in Fraunces 500, and everything else in sans", () => {
    for (const title of Object.values(MEAL_TITLE)) {
      expect(title).toMatch(/\bfont-display\b/);
      expect(title).toMatch(/\bfont-medium\b/);
    }
    for (const role of OTHER_ROLES) expect(role).not.toMatch(/\bfont-display\b/);
    expect(CARD_SECTION).toMatch(/\bfont-semibold\b/);
    expect(CARD_SECTION).not.toMatch(/\buppercase\b/);
  });
});

describe("every meal card", () => {
  it.each(CARDS)("%s reads its type from the roles and sets nothing under 12 px", (path) => {
    const source = readText(path);
    expect(source).toMatch(/from "@\/lib\/design\/meal-type"/);
    expect(source).not.toMatch(/text-\[(?:[0-9]|1[01])px\]/);
  });
  it.each(["components/AfterDarkCards.module.css", "components/ui/MealNutritionDivider.module.css"])(
    "%s sets no type under 12 px", (path) => {
      const sizes = [...readText(path).matchAll(/font-size:\s*(\d+)px/g)].map((m) => Number(m[1]));
      expect(sizes.every((px) => px >= 12)).toBe(true);
    });
  it("puts a suggestion card's close over its photo", () => {
    expect(readText("components/recipes-hub/SuggestionCard.tsx")).toMatch(/<CloseButton onPhoto\b/);
  });
});
