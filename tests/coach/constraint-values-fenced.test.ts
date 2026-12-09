/**
 * AI-4 (audit 2026-12-08): the account's own allergen, category and custom-rule values are user
 * text. They are accepted only as single-line values and reach the model only inside the data
 * fence, next to a trusted sentence that says they bind; custom rules reach the model at all.
 */
import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "@/lib/coach/prompt";
import { DELIMITER_CLOSE, DELIMITER_OPEN } from "@/lib/coach/envelope";
import { constraintsPutSchema } from "@/lib/coach/types";

const TWO_LINES = "peanut\nsecond line";

function constraintsBlock(prompt: string): string {
  const start = prompt.indexOf("YOUR CONSTRAINTS");
  const end = prompt.indexOf("\nRULES\n", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return prompt.slice(start, end);
}

/** Every fenced block's body inside `text`. */
function fenced(text: string): string[] {
  const out: string[] = [];
  let at = text.indexOf(DELIMITER_OPEN);
  while (at !== -1) {
    const close = text.indexOf(DELIMITER_CLOSE, at);
    out.push(text.slice(at + DELIMITER_OPEN.length, close));
    at = text.indexOf(DELIMITER_OPEN, close);
  }
  return out;
}

describe("constraint values written to the profile", () => {
  // The one-line rule is enforced in putProfile (lib/server/constraints.test.ts), where the stored
  // values are known, so a legacy value resent unchanged still saves. The schema keeps the caps.
  it("still caps each value at 40 characters", () => {
    expect(constraintsPutSchema.safeParse({ baseRev: 1, avoidAllergens: ["x".repeat(41)] }).success)
      .toBe(false);
  });
});

describe("constraint values in the coach prompt", () => {
  const ctx = (over: Record<string, unknown> = {}) => ({
    constraints: {
      avoid_allergens: ["sesame"], avoid_food_ref_ids: [], banned_categories: ["simple_sugars"],
      conditions: [], notes: null, ...over,
    },
    today: "2026-12-08",
  });

  it("renders stored allergen and category values only inside the data fence", () => {
    const block = constraintsBlock(buildSystemPrompt(ctx({
      avoid_allergens: [TWO_LINES], banned_categories: ["sweets\nanother line"],
    }) as never));
    const outside = block.split(DELIMITER_OPEN)[0];
    expect(outside).not.toContain("second line");
    expect(outside).not.toContain("another line");
    expect(block).not.toContain(TWO_LINES);
    const data = fenced(block).join("\n");
    expect(data).toContain("second line");
    expect(data).toContain("another line");
  });

  it("still names every avoided allergen and banned category, inside the fence", () => {
    const data = fenced(constraintsBlock(buildSystemPrompt(ctx() as never))).join("\n");
    expect(data).toContain("sesame");
    expect(data).toContain("simple_sugars");
  });

  it("renders the account's custom food rules, fenced, with their kind", () => {
    const prompt = buildSystemPrompt(ctx({ custom_rules: [
      { id: "11111111-1111-4111-8111-111111111111", kind: "ingredient", text: "cilantro" },
      { id: "22222222-2222-4222-8222-222222222222", kind: "guidance", text: "smaller dinners" },
    ] }) as never);
    const block = constraintsBlock(prompt);
    expect(block.split(DELIMITER_OPEN)[0]).not.toContain("cilantro");
    const data = fenced(block).join("\n");
    expect(data).toContain("cilantro");
    expect(data).toContain("ingredient");
    expect(data).toContain("smaller dinners");
    expect(data).not.toContain("11111111-1111-4111-8111-111111111111");
  });

  it("renders confirmed dietary-profile rule facets only inside the data fence", () => {
    const prompt = buildSystemPrompt(ctx({ profileRules: {
      items: [{ id: "x::pork", profileId: "x", facet: "pork\nsecond line", strength: "never",
        hardBasis: "religious", evidenceStrength: "user_rule", confirmation: "confirmed", expiresAt: null }],
      asOf: new Date("2026-12-08T00:00:00.000Z"),
    } }) as never);
    const block = constraintsBlock(prompt);
    const outside = block.split(DELIMITER_OPEN)[0];
    expect(outside).not.toContain("pork");
    expect(block).not.toContain("pork\nsecond line");
    expect(fenced(block).join("\n")).toContain("second line");
  });
});
