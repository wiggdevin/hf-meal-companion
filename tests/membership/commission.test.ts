import { describe, expect, it } from "vitest";
import { commissionOf, type ReferralMovement } from "@/lib/server/business/commission";

const DAY = 24 * 60 * 60_000;
const START = Date.parse("2040-01-01T00:00:00Z");
const day = (n: number) => START + n * DAY;
/** Made-up numbers: 10 % of 1000 without tax is 100. */
const TERMS = { rateBps: 1000, holdDays: 30, validUntil: day(365) };
const movement = (kind: ReferralMovement["kind"], source: number, at: number, grossMinor: number, more: Partial<ReferralMovement> = {}): ReferralMovement =>
  ({ kind, source, at: day(at), grossMinor, taxMinor: 0, status: "available", ...more });
const paid = (source: number, at: number, more: Partial<ReferralMovement> = {}) => movement("charge", source, at, 1100, { taxMinor: 100, ...more });
const earned = (movements: ReferralMovement[], asOf: number, terms = TERMS) => {
  const { converted, pendingMinor, clearedMinor } = commissionOf(terms, movements, day(asOf));
  return [converted, pendingMinor, clearedMinor];
};

describe("commissionOf", () => {
  it("gives nothing without a payment", () => expect(earned([], 100)).toEqual([false, 0, 0]));

  it("takes the share without the tax, and clears it exactly when the hold period is over", () => {
    expect(commissionOf(TERMS, [paid(1, 0)], day(30) - 1)).toEqual({ converted: true, pendingMinor: 100, clearedMinor: 0 });
    expect(earned([paid(1, 0)], 30)).toEqual([true, 0, 100]);
    expect(earned([paid(1, 0), paid(2, 30)], 45)).toEqual([true, 100, 100]);
  });

  it("does not clear money that the provider has not settled", () => {
    expect(earned([paid(1, 0, { status: "pending" })], 200)).toEqual([true, 100, 0]);
  });

  it("earns nothing from the end of the agreement on, and keeps what came before", () => {
    const terms = { ...TERMS, validUntil: day(10) };
    expect(earned([paid(1, 10)], 100, terms)).toEqual([false, 0, 0]);
    expect(earned([paid(1, 9), paid(2, 10)], 100, terms)).toEqual([true, 0, 100]);
  });

  it("takes it back in full or in part, during the hold period and after it", () => {
    for (const kind of ["refund", "dispute"] as const) {
      expect(earned([paid(1, 0), movement(kind, 2, 5, -1100)], 10)).toEqual([false, 0, 0]);
      expect(earned([paid(1, 0), movement(kind, 2, 90, -1100)], 100)).toEqual([false, 0, 0]);
      expect(earned([paid(1, 0), movement(kind, 2, 5, -550)], 40)).toEqual([true, 0, 50]);
    }
  });

  it("gives it again when a dispute is won or a refund fails", () => {
    for (const kind of ["refund", "dispute"] as const) {
      expect(earned([paid(1, 0), movement(kind, 2, 5, -1100), movement(kind, 2, 60, 1100)], 100)).toEqual([true, 0, 100]);
    }
  });

  it("counts a payment that failed later as none", () => {
    expect(earned([paid(1, 0), movement("charge", 1, 3, -1100, { taxMinor: -100 })], 100)).toEqual([false, 0, 0]);
  });

  it("takes a refund from the newest payment before it, never from a later one", () => {
    const back = movement("refund", 9, 40, -1100);
    expect(earned([paid(1, 0), paid(2, 35), back, paid(3, 41)], 50)).toEqual([true, 100, 100]);
    expect(earned([paid(1, 0), paid(2, 35), { ...back, grossMinor: -1650 }], 50)).toEqual([true, 0, 50]);
    expect(earned([paid(1, 0), { ...back, grossMinor: -5000 }, paid(3, 41)], 50)).toEqual([true, 100, 0]);
  });

  it("gives the same answer in any order", () => {
    const all = [paid(1, 0), paid(2, 35), movement("refund", 9, 40, -300), movement("dispute", 8, 20, -1100), movement("dispute", 8, 30, 1100)];
    expect(earned([...all].reverse(), 50)).toEqual(earned(all, 50));
  });

  it("rounds down for each payment, never below zero, and stays exact for very large amounts", () => {
    expect(earned([movement("charge", 1, 0, 19), movement("charge", 2, 0, 19)], 100)).toEqual([true, 0, 2]);
    expect(earned([paid(1, 0)], 100, { ...TERMS, rateBps: 0 })).toEqual([true, 0, 0]);
    expect(earned([movement("charge", 1, 0, 9_007_199_254_740_991)], 100, { ...TERMS, rateBps: 10_000 })).toEqual([true, 0, 9_007_199_254_740_991]);
  });
});
