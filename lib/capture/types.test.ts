import { describe, expect, it } from "vitest";
import { followUpSubject, gaveNoAmount, MAX_CHOICES, portionFollowUps, type FollowUpItem } from "./follow-ups";
import { proposeRequestSchema, signRequestSchema } from "./types";
import type { DraftItem } from "./types";
import type { CachedPortion } from "@/lib/db/catalog-cache";

const MEDIA = "media/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.jpg";
const BASE = { localDate: "2026-09-11", tz: "America/New_York", slot: "meal-1" };
const item = (seq: number, label: string, confidence: number, patch: Partial<DraftItem> = {}): DraftItem => ({
  seq, label, foodRefId: `ref-${seq}`, catalogFoodRevisionId: seq, grams: 150, qty: 1, unit: "whole",
  portionId: null, confidence, policy: { verdict: "unverified" }, alternatives: [], autoResolved: true, ...patch,
});
const p = (id: number, description: string, gramWeight: number, isDefault = false): CachedPortion =>
  ({ id, description, gramWeight, isDefault });
const PORTIONS = [p(1, "small", 100), p(2, "sandwich", 180, true), p(3, "large", 260)];
const shown = (items: DraftItem[]): FollowUpItem[] => items.map((i) => ({ seq: i.seq, portionId: null }));
describe("capture types & follow-ups", () => {
  it.each([
    ["valid image", { kind: "image", contentType: "image/jpeg", bytes: 1024 }, true],
    ["valid audio", { kind: "audio", contentType: "audio/aac", bytes: 1 }, true],
    ["unknown contentType", { kind: "image", contentType: "image/gif", bytes: 1024 }, false],
    ["bytes over 8 MB cap", { kind: "image", contentType: "image/jpeg", bytes: 8388609 }, false],
    ["bytes of 0", { kind: "image", contentType: "image/jpeg", bytes: 0 }, false],
  ])("sign: %s", (_n, input, ok) => expect(signRequestSchema.safeParse(input).success).toBe(ok));
  it.each([
    ["valid text", { method: "text", text: "a bowl of rice and chicken" }, true],
    ["valid voice", { method: "voice", mediaPath: MEDIA }, true],
    ["valid label", { method: "label", mediaPath: MEDIA }, true],
    ["valid photo", { method: "photo", mediaPath: MEDIA }, true],
    ["text with mediaPath", { method: "text", mediaPath: MEDIA }, false],
    ["voice with text", { method: "voice", text: "a bowl of rice and chicken" }, false],
    ["traversal mediaPath", { method: "photo", mediaPath: "media/../11111111-1111-1111-1111-111111111111.jpg" }, false],
    ["unknown slot", { method: "text", slot: "snack-99", text: "a bowl of rice" }, false],
    ["malformed localDate", { method: "text", localDate: "09/11/2026", text: "a bowl of rice" }, false],
  ])("propose: %s", (_n, patch, ok) => expect(proposeRequestSchema.safeParse({ ...BASE, ...patch }).success).toBe(ok));
  it("asks about low-confidence item with no amount, default first", () => {
    const proposed = [item(0, "a Turkey sandwich with cheese", 0.4)];
    const [q] = portionFollowUps(proposed, shown(proposed), () => PORTIONS);
    expect(q).toMatchObject({ question: "How much of the turkey sandwich with cheese did you have?", answeredPortionId: null });
    expect(q.choices.map((c) => c.id)).toEqual([2, 1, 3]);
  });
  it("asks at most two, least confident first", () => {
    const proposed = [item(0, "toast", 0.5), item(1, "soup", 0.2), item(2, "salad", 0.3)];
    expect(portionFollowUps(proposed, shown(proposed), () => PORTIONS).map((q) => q.seq)).toEqual([1, 2]);
  });
  it("skips confident, stated-amount, removed, and portionless items", () => {
    const proposed = [item(0, "rice", 0.9), item(1, "eggs", 0.3, { qty: 2 }), item(2, "chicken", 0.3, { qty: 150, unit: "g" }),
      item(3, "soup", 0.3), item(4, "mystery stew", 0.3)];
    const cur = [...shown(proposed).slice(0, 3), { seq: 3, removed: true, portionId: null }, { seq: 4, portionId: null }];
    expect(portionFollowUps(proposed, cur, (r) => (r.seq === 4 ? [] : PORTIONS))).toEqual([]);
  });
  it("marks chosen portion and caps choices", () => {
    const many = Array.from({ length: 7 }, (_, i) => p(10 + i, `p${i}`, 50 + i));
    const [q] = portionFollowUps([item(0, "bagel", 0.4)], [{ seq: 0, portionId: 11 }], () => many);
    expect([q.choices.length, q.answeredPortionId]).toEqual([MAX_CHOICES, 11]);
  });
  it("reads no-amount rule and tidies subject", () => {
    expect([gaveNoAmount({ qty: 1, unit: "whole" }), ...[{ qty: 2, unit: "whole" }, { qty: 1, unit: "slice" },
      { qty: 0.5, unit: "whole" }, { qty: 0, unit: "whole" }].map(gaveNoAmount)]).toEqual([true, false, false, false, false]);
    expect([followUpSubject("The BLT"), followUpSubject("an Apple")]).toEqual(["BLT", "apple"]);
  });
  it("does not ask after explicit half or quarter", () => {
    const proposed = [item(0, "sandwich", 0.3, { qty: 0.5 }), item(1, "melon", 0.3, { qty: 0.25 })];
    expect(portionFollowUps(proposed, shown(proposed), () => PORTIONS)).toEqual([]);
  });
});
