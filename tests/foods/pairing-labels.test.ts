import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CALL_REGISTRY } from "@/lib/ai/call-registry";
import { LANES } from "@/lib/ai/lanes";
import { jevProvenance, pairPlausibilityPayload } from "@/lib/ai/payloads";
import { PAIR_QUESTION, type PairItem } from "@/lib/foods/pairing/questions";
import {
  emptyStore, LABEL_STORE_PATH, labelKey, labelsFor, mergeLabels, missingItems, readStore, storeText,
} from "@/scripts/pairing/labels";
import { reproducibilitySample } from "@/scripts/pairing/pairs";
import { PAIRS } from "./_pairing_helpers";

const model = LANES.judge.model, sample = reproducibilitySample(PAIRS);
const item: PairItem = {
  id: "poultry__rice__main", anchor: "Chicken breast, roasted", sides: ["White rice, cooked"], occasion: "lunch or dinner",
};
describe("acceptance 2: label store and pair_plausibility purpose", () => {
  it("covers <= 60 items without overwriting on refresh, keys properly, and validates D0 payloads", () => {
    const store = readStore(), before = storeText(store);
    expect([sample.length <= 60, missingItems(store, sample, model), labelsFor(store, sample, model).size])
      .toEqual([true, [], sample.length]);
    expect([readFileSync(LABEL_STORE_PATH, "utf8"),
      storeText(mergeLabels(store, sample.map((one) => ({ item: one, p: 0.123 })), model))]).toEqual([before, before]);
    expect(labelKey(model, item)).toBe(labelKey(model, { ...item }));
    expect(labelKey(model, item)).toBe(labelKey(model, { ...item, id: "other" }));
    expect(labelKey("other-model", item)).not.toBe(labelKey(model, item));
    expect(labelKey(model, { ...item, occasion: "snack" })).not.toBe(labelKey(model, item));
    const two = mergeLabels(mergeLabels(emptyStore(), [{ item, p: 0.9 }], model), [{ item, p: 0.2 }], "jev-next");
    expect([two.labels.length, labelsFor(two, [item], model).get(item.id), labelsFor(two, [item], "jev-next").get(item.id),
      missingItems(two, [item], model)]).toEqual([2, 0.9, 0.2, []]);
    expect(CALL_REGISTRY.pair_plausibility).toEqual({ provider: "typesafe", dataClass: "D0", builder: "pairPlausibilityPayload" });
    const payload = pairPlausibilityPayload({ items: [{ ...item, userId: "u1", note: "allergic to peanuts" } as PairItem] });
    expect([jevProvenance(payload), payload.state]).toEqual(["pair_plausibility",
      { items: { [item.id]: { anchor: item.anchor, sides: item.sides, occasion: item.occasion } } }]);
    const q = (payload.questions as Record<string, { instructions: string; criteria: unknown }>)[item.id];
    expect(q.instructions).toBe(`Evaluate only state.items["${item.id}"]. ${PAIR_QUESTION.instructions}`);
    expect(q.criteria).toEqual(PAIR_QUESTION.criteria);
    for (const [bad, re] of [[{ ...item, id: "Bad Id!" }, /slug/], [{ ...item, anchor: "<script>" }, /catalog/],
      [{ ...item, sides: [] }, /catalog/], [{ ...item, occasion: "brunch" as never }, /occasion/]] as const) {
      expect(() => pairPlausibilityPayload({ items: [bad] })).toThrow(re);
    }
    expect(() => pairPlausibilityPayload({
      items: PAIRS.slice(0, 2000).map((p) => ({ id: p.id, anchor: p.anchorName, sides: [p.sideName], occasion: p.occasion })),
    })).not.toThrow();
  });
});
