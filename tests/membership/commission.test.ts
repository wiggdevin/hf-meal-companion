import { describe, expect, it } from "vitest";
import { commissionOf, type ReferralMovement } from "@/lib/server/business/commission";

const DAY = 24 * 60 * 60_000;
const START = Date.parse("2040-01-01T00:00:00Z");
const day = (n: number) => START + n * DAY;
/** Made-up numbers: 10 % of 1000 without tax is 100. */
const TERMS = { rateBps: 1000, holdDays: 30, validUntil: day(365) };
const movement = (kind: ReferralMovement["kind"], payment: number | null, at: number, grossMinor: number, more: Partial<ReferralMovement> = {}): ReferralMovement =>
  ({ kind, payment, at: day(at), grossMinor, taxMinor: 0, availableAt: day(at + 2), ...more });
const paid = (payment: number, at: number, more: Partial<ReferralMovement> = {}) => movement("charge", payment, at, 1100, { taxMinor: 100, ...more });
/** Money that goes back. The provider names the tax of a refund and none for a dispute. */
const back = (kind: "refund" | "dispute", payment: number | null, at: number, gross: number) =>
  movement(kind, payment, at, gross, { taxMinor: kind === "refund" ? gross / 11 : 0 });
const earned = (movements: ReferralMovement[], asOf: number, terms = TERMS, referredAt = START) => {
  const { converted, pendingMinor, clearedMinor } = commissionOf(terms, referredAt, movements, day(asOf));
  return [converted, pendingMinor, clearedMinor];
};
const BACK = ["refund", "dispute"] as const;

describe("commissionOf", () => {
  it("gives nothing without a payment", () => expect(earned([], 100)).toEqual([false, 0, 0]));

  it("takes the share without the tax, and clears it exactly when the hold period is over", () => {
    expect(commissionOf(TERMS, START, [paid(1, 0)], day(30) - 1)).toEqual({ converted: true, pendingMinor: 100, clearedMinor: 0 });
    expect(earned([paid(1, 0)], 30)).toEqual([true, 0, 100]);
    expect(earned([paid(1, 0), paid(2, 30)], 45)).toEqual([true, 100, 100]);
  });

  it("clears by the day the provider makes the money available, not before and not without one", () => {
    expect(earned([paid(1, 0, { availableAt: day(40) })], 39)).toEqual([true, 100, 0]);
    expect(earned([paid(1, 0, { availableAt: day(40) })], 40)).toEqual([true, 0, 100]);
    expect(earned([paid(1, 0, { availableAt: null })], 200)).toEqual([true, 100, 0]);
  });

  it("counts only payments from the referral to before the end of the agreement", () => {
    const terms = { ...TERMS, validUntil: day(10) };
    expect(earned([paid(1, 10)], 100, terms)).toEqual([false, 0, 0]);
    expect(earned([paid(1, 9), paid(2, 10)], 100, terms)).toEqual([true, 0, 100]);
    expect(earned([paid(1, 0), paid(2, 5)], 100, terms, day(5))).toEqual([true, 0, 100]);
    expect(earned([paid(1, 0)], 100, terms, START + 1)).toEqual([false, 0, 0]);
  });

  it("takes it back in full or in part, during the hold period and after it", () => {
    for (const kind of BACK) {
      expect(earned([paid(1, 0), back(kind, 1, 5, -1100)], 10), kind).toEqual([false, 0, 0]);
      expect(earned([paid(1, 0), back(kind, 1, 90, -1100)], 100), kind).toEqual([false, 0, 0]);
      expect(earned([paid(1, 0), back(kind, 1, 5, -550)], 40), kind).toEqual([true, 0, 50]);
    }
  });

  it("uses the tax that the refund itself names", () => {
    // 1100 with 100 tax, and 600 with 100 tax went back: 500 without tax is left.
    expect(earned([paid(1, 0), movement("refund", 1, 5, -600, { taxMinor: -100 })], 40)).toEqual([true, 0, 50]);
    expect(earned([paid(1, 0), movement("refund", 1, 5, -500)], 40)).toEqual([true, 0, 50]);
  });

  it("gives it again when a dispute is won or a refund fails", () => {
    for (const kind of BACK) {
      expect(earned([paid(1, 0), back(kind, 1, 5, -1100), back(kind, 1, 60, 1100)], 100), kind).toEqual([true, 0, 100]);
      expect(earned([paid(1, 0, { grossMinor: 1101, taxMinor: 101 }), movement(kind, 1, 5, -55), movement(kind, 1, 6, 55)], 100), kind).toEqual([true, 0, 100]);
    }
  });

  it("counts a payment that failed later as none", () => {
    expect(earned([paid(1, 0), paid(1, 3, { grossMinor: -1100, taxMinor: -100 })], 100)).toEqual([false, 0, 0]);
  });

  it("takes money back from its own payment only, also across the end of the agreement and the referral", () => {
    for (const kind of BACK) {
      const terms = { ...TERMS, validUntil: day(10) };
      expect(earned([paid(1, 0), paid(2, 20), back(kind, 1, 30, -1100)], 100, terms), kind).toEqual([false, 0, 0]);
      expect(earned([paid(1, 0), paid(2, 20), back(kind, 2, 30, -1100)], 100, terms), kind).toEqual([true, 0, 100]);
      expect(earned([paid(1, 0), paid(2, 20), back(kind, 1, 30, -1100)], 100, TERMS, day(1)), kind).toEqual([true, 0, 100]);
      // Two payments in the same second.
      expect(earned([paid(1, 0), paid(2, 0, { grossMinor: 2200, taxMinor: 200 }), back(kind, 1, 0, -1100)], 100), kind).toEqual([true, 0, 200]);
    }
  });

  it("clears nothing of an account while it is not known which payment the money belongs to", () => {
    for (const kind of BACK) {
      for (const unknown of [null, 9]) expect(earned([paid(1, 0), paid(2, 1), back(kind, unknown, 5, -1100)], 100), kind).toEqual([true, 200, 0]);
    }
    expect(earned([paid(1, 0), movement("charge", null, 1, 1100, { taxMinor: 100 })], 100)).toEqual([true, 200, 0]);
  });

  it("gives the same answer in any order", () => {
    const all = [paid(1, 0), paid(2, 35), back("refund", 2, 40, -330), back("dispute", 1, 20, -1100), back("dispute", 1, 30, 1100)];
    expect(earned([...all].reverse(), 50)).toEqual(earned(all, 50));
    expect(earned(all, 50)).toEqual([true, 70, 100]);
  });

  it("rounds down for each payment, never below zero, and stays exact for large amounts", () => {
    expect(earned([movement("charge", 1, 0, 19), movement("charge", 2, 0, 19)], 100)).toEqual([true, 0, 2]);
    expect(earned([paid(1, 0)], 100, { ...TERMS, rateBps: 0 })).toEqual([true, 0, 0]);
    expect(earned([movement("charge", 1, 0, 9_007_199_254_740_991)], 100, { ...TERMS, rateBps: 10_000 })).toEqual([true, 0, 9_007_199_254_740_991]);
  });
});
