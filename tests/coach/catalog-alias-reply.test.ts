import { describe, expect, it } from "vitest";
import { foodEvidenceFor } from "@/lib/coach/food-evidence";
import { hitNamesPhrase } from "@/lib/coach/reply-mentions";
import { withoutLogConfirmations } from "@/lib/coach/log-confirmation";
import { cardEvidence } from "@/lib/coach/reply-check";
import { startReplyScan } from "@/lib/server/reply-check";
import { newModelState, scanReply } from "@/lib/server/coach-turn/model-state";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import type { EvidenceByName } from "@/lib/coach/policy";

const REF = "3f1b1a2c-0000-4000-8000-000000000001";
const REF2 = "3f1b1a2c-0000-4000-8000-000000000002";
const NAME = "Chicken breast, roasted";
const entry = (foodRefId = REF, onAvoidList = false): EvidenceByName[string] => ({
  foodRefId, allergenTags: [], category: [], onEatsList: true, onAvoidList,
});
const ev = { [NAME]: entry() };
const ports = { searchFoods: async () => [], profileRules: async () => null };
const scanText = (text: string, evidence: EvidenceByName, profile = EMPTY_PROFILE) =>
  startReplyScan({ userId: "u", text, named: [], evidence, profile }, ports, Date.now() + 1000);

describe("catalog-qualified labels and composition evidence in reply guard", () => {
  it("clears valid generic prose, holds unproven dishes/preps, and checks aliases and confirmations", async () => {
    for (const text of ["I have built a meal using chicken and corn tortillas.",
      "Next Tuesday's lunch is set to 150 g roasted chicken and 160 g rice."]) {
      expect(await scanText(text, { ...ev, "Corn tortilla": entry("corn"), "Rice, white, cooked": entry("rice") },
        { ...EMPTY_PROFILE, avoid_food_ref_ids: ["other"] })).toMatchObject({ complete: true, failing: [] });
    }
    for (const text of ["I have built a chicken wrap.", "Next Tuesday's lunch is set to grilled chicken."]) {
      expect((await scanText(text, ev, { ...EMPTY_PROFILE, avoid_allergens: ["gluten"] })).failing.length).toBeGreaterThan(0);
    }
    const held = { "Oatmeal, cooked with water": entry(), "Blueberries, raw": entry("berry") };
    expect(cardEvidence({ name: "oatmeal" }, held).foodRefId).toBe(REF);
    expect(cardEvidence({ name: "blueberries" }, held).foodRefId).toBe("berry");
    expect(cardEvidence({ name: "oatmeal", foodRefId: "forged" }, held).foodRefId).toBeNull();
    const rice = { "Rice, white, cooked": entry() };
    const log = [{ name: "Rice, white, cooked", grams: 1, foodRefId: REF, at: "01:14" }];
    expect(withoutLogConfirmations("Logged 1 g of cooked white rice at 01:14.", log, rice)).toBe("");
    for (const bad of ["Logged 1 g of raw white rice at 01:14.",
      "Logged 2 g of cooked white rice at 01:14.", "Logged 1 g of cooked white rice at 02:14."]) {
      expect(withoutLogConfirmations(bad, log, rice)).toBe(bad);
    }
    for (const name of ["fried chicken", "breaded chicken", "chicken salad", "soy chicken", "shrimp chicken"]) {
      expect(hitNamesPhrase(NAME, name)).toBe(false);
      expect(foodEvidenceFor(ev, name)).toBeUndefined();
    }
    expect(hitNamesPhrase("Chicken salad", "chicken")).toBe(false);
    expect(hitNamesPhrase("Soy chicken", "chicken")).toBe(false);
    const split = { ...ev, "Chicken thigh, roasted": entry("other") };
    expect(foodEvidenceFor(split, "chicken")).toMatchObject({ foodRefId: null, ambiguous: true });
    expect((await scanText("Try chicken.", split, { ...EMPTY_PROFILE, avoid_food_ref_ids: ["unrelated"] })).failing).not.toEqual([]);
    expect((await scanText("Try chicken for dinner.", ev, { ...EMPTY_PROFILE, avoid_food_ref_ids: [REF] })).failing)
      .toContainEqual(expect.objectContaining({ name: NAME, reason: expect.any(String) }));
  });

  it("propagates server composition evidence, waits for grounding, and holds bad or Avoid hits", async () => {
    const compEv = { [NAME]: { ...entry(), catalogFoodRevisionId: 12 } };
    const turn = { userId: "u1", req: { text: "dinner?" }, replyDeadlineAt: Date.now() + 1000 } as OpenTurn;
    const runScan = (foodEvidence: EvidenceByName = compEv, foodRefId = REF, blocked = false) =>
      scanReply(turn, { profile: { ...EMPTY_PROFILE, avoid_allergens: ["fish"], avoid_food_ref_ids: blocked ? [REF] : [] },
        foodEvidence, replyPorts: ports } as unknown as TurnKit, newModelState([], 0),
      blocked ? `Try ${NAME}.` : "Choose an option.", [{ name: NAME, foodRefId }]).scan;
    expect((await runScan()).failing).toEqual([]);
    const lateEv: EvidenceByName = {};
    let done!: (v: { names: Set<string>; refs: Set<string> }) => void;
    const grounded = new Promise<{ names: Set<string>; refs: Set<string> }>((res) => { done = res; });
    const pending = scanReply(turn, { profile: { ...EMPTY_PROFILE, avoid_allergens: ["fish"] }, foodEvidence: lateEv,
      replyPorts: ports } as unknown as TurnKit, newModelState([], 0), "Choose an option.", [{ name: NAME, foodRefId: REF }],
    [], grounded).scan;
    Object.assign(lateEv, compEv); done({ names: new Set(), refs: new Set() });
    expect((await pending).failing).toEqual([]);
    expect((await runScan(compEv, REF2)).failing).toContainEqual(expect.objectContaining({ name: NAME, reason: "unchecked_id" }));
    expect((await runScan({})).failing).toContainEqual(expect.objectContaining({ name: NAME, reason: "unchecked_id" }));
    expect((await runScan(compEv, REF, true)).failing.some((i) => i.name === NAME && i.reason !== "unchecked_id")).toBe(true);
  });
});
