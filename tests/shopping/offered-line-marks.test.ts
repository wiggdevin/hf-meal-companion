/** A food that the app put forward for the list: what the rules could not check is said, also when the line has no account record. */
import { describe, expect, it } from "vitest";
import { isOfferedLine, shoppingRuleMark, UNAVAILABLE_CONTEXT, type MarkableItem, type ShoppingRuleContext } from "@/lib/shopping/rule-marks";
import type { IngredientIdentity } from "@/lib/shopping/types";
import { PB_REF, refId, ruleCtx, ruleFacts } from "./_s3_routes";

const record = (over: Partial<IngredientIdentity>): IngredientIdentity =>
  ({ foodRefId: null, foodDbId: null, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "as_purchased", ...over });
type Line = Omit<MarkableItem, "name">;
/** Ticked by the app, tapped by the person among the app's likes, and typed by the person. */
const suggested = (identity: IngredientIdentity | null = null): Line => ({ origin: "manual", purchaseConversionStatus: "estimated", identity });
const tapped = (identity: IngredientIdentity): Line => ({ origin: "manual", purchaseConversionStatus: "unknown", identity });
const typed: Line = { origin: "manual", purchaseConversionStatus: "unknown", identity: null };
const nameOnly = record({}), row = (foodDbId: string) => record({ foodDbId });
const peanut = ruleCtx({ avoid_allergens: ["peanut"] }), milk = ruleCtx({ avoid_allergens: ["milk"] }), free = ruleCtx({});
const verdict = (name: string, line: Line, context: ShoppingRuleContext) => shoppingRuleMark({ name, ...line }, context)?.verdict ?? null;

describe("which lines the app answers for", () => {
  it("are the ones it put forward: ticked by it, or saved with a food's record", () => {
    expect([suggested(), tapped(nameOnly), tapped(refId(PB_REF)), typed, { ...suggested(), origin: "plan" as const }].map((l) => isOfferedLine(l as MarkableItem)))
      .toEqual([true, true, true, false, false]);
  });
});

describe("an offered food without an account record", () => {
  it("is marked when its name alone cannot answer for a mixed or packaged food, and a typed one keeps its own rule", () => {
    expect([verdict("Protein bar", suggested(), peanut), verdict("Granola", suggested(), peanut)]).toEqual(["unknown", "unknown"]);
    expect([verdict("Protein bar", typed, peanut), verdict("Granola", typed, peanut)]).toEqual([null, null]);
    expect([verdict("Peanut butter", suggested(), peanut), verdict("Peanut butter", typed, peanut)]).toEqual(["blocked", "blocked"]);
  });
  it("is not marked for a plain food, or without any rule", () => {
    expect(["Broccoli", "Banana"].map((name) => verdict(name, suggested(), peanut))).toEqual([null, null]);
    expect([verdict("Granola", suggested(), free), verdict("Granola", tapped(nameOnly), free)]).toEqual([null, null]);
  });
  it("goes on saying that it was not checked when it was saved as a name only", () => {
    expect([verdict("Broccoli", tapped(nameOnly), peanut), verdict("Protein bar", suggested(nameOnly), peanut)]).toEqual(["unknown", "unknown"]);
    expect(shoppingRuleMark({ name: "Miso", ...suggested(nameOnly) }, peanut)).toEqual({ verdict: "unknown", reason: "We couldn't check Miso against your food rules." });
    expect(verdict("Peanut butter", tapped(nameOnly), peanut)).toBe("blocked");
  });
  it("is read by its name when the phone found it fine and has no record of it", () => {
    const fine = (name: string) => tapped(record({ variantKey: `offered:${name.toLowerCase()}` }));
    expect(["Broccoli", "Protein bar", "Peanut butter"].map((name) => verdict(name, fine(name), peanut))).toEqual([null, "unknown", "blocked"]);
    expect(verdict("Protein bar", fine("Protein bar"), free)).toBeNull();
  });
  it("is unknown when a part of the rules could not be read", () => {
    const noEvidence = ruleCtx({ avoid_allergens: ["peanut"] }, { evidenceStatus: "unavailable" });
    for (const context of [UNAVAILABLE_CONTEXT, noEvidence, { ...peanut, avoid: null }, { ...peanut, profile: null }]) {
      expect([verdict("Broccoli", suggested(), context), verdict("Broccoli", suggested(row("broccoli-raw")), context)]).toEqual(["unknown", "unknown"]);
    }
    // Diet settings that could not be read can hide a rule ("vegetarian" and a typed "salmon"), so a typed line says so too.
    expect([verdict("Salmon", typed, noEvidence), verdict("Broccoli", typed, noEvidence)]).toEqual(["unknown", "unknown"]);
    expect(verdict("Peanut butter", typed, noEvidence)).toBe("blocked");
  });
  it("leaves only a name that is a household item as a whole unmarked", () => {
    const noEvidence = ruleCtx({ avoid_allergens: ["peanut"] }, { evidenceStatus: "unavailable" });
    const mixed = ["Razor clams", "Cheese straws", "Salmon in foil", "Chicken snack bag"];
    expect(mixed.map((name) => verdict(name, typed, noEvidence))).toEqual(mixed.map(() => "unknown"));
    const household = ["Soap", "Paper towels", "Hand soap", " Cat  food "];
    expect(household.map((name) => verdict(name, typed, noEvidence))).toEqual(household.map(() => null));
  });
});

describe("an offered food from the bundled list", () => {
  it("is judged by its own row, whatever the line is called", () => {
    expect([verdict("Peanut butter", suggested(row("peanut-butter")), peanut), verdict("My spread", suggested(row("peanut-butter")), peanut)]).toEqual(["blocked", "blocked"]);
    expect([verdict("Peanut butter", suggested(row("peanut-butter")), milk), verdict("Peanut butter", suggested(row("peanut-butter")), free)]).not.toContain("blocked");
  });
  it("is unknown when the list does not have the row", () => {
    expect(verdict("Broccoli", suggested(row("not-a-row")), peanut)).toBeNull();
    expect(verdict("Protein bar", suggested(row("not-a-row")), peanut)).toBe("unknown");
  });
});

describe("an offered food with an account record", () => {
  const facts = (over: Parameters<typeof ruleFacts>[0]) => ruleCtx({ avoid_allergens: ["peanut"] }, { byIdentity: { [`ref:${PB_REF}`]: ruleFacts(over) } });
  it("is judged by what is stored about that record", () => {
    const line = suggested(refId(PB_REF));
    expect(verdict("Trail mix", line, facts({ foodName: "Trail mix", allergenTags: ["peanut"] }))).toBe("blocked");
    expect(verdict("Trail mix", line, facts({ foodName: "Trail mix" }))).toBe("unknown");
    expect(verdict("Trail mix", line, facts({ foodName: "Trail mix", allergenEvidence: { peanut: { level: "not_listed", labelComplete: true } } }))).toBeNull();
    expect(verdict("Trail mix", line, peanut)).toBe("unknown");
  });
});
