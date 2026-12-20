import { describe, expect, it } from "vitest";
import { identityKey } from "@/lib/shopping/aggregate";
import { formatQuoteAge } from "@/lib/shopping/compare-stores";
import { STALE_AFTER_DAYS } from "@/lib/shopping/pricing";
import {
  CEDAR, HARBOR, VALLEY, compareAt, completeMultiStoreFixture, controlledMultiStoreFixture,
  idOf, sLine, sManual, sQuote,
} from "./_s1_fixtures";

const chickpeasId = idOf("ref-chickpeas");
const cKey = identityKey(chickpeasId);
const cLine = () => sLine({ id: "l1", name: "Chickpeas", identity: chickpeasId, needGrams: 500 });
const quote = (id: string, key: string, storeId: string | null, amount: number, over: object = {}) =>
  sQuote({ id, key, storeId, amount, gramsPerUnit: 500, ...over });

describe("compareStores (JD-007)", () => {
  it("isolates quotes per store, picks complete winners/ties, and formats ages", () => {
    const iso = compareAt([cLine()], [HARBOR, CEDAR], [
      quote("q-h", cKey, HARBOR.placeId, 3, { storeName: HARBOR.name }),
      quote("q-0", cKey, null, 1.5, { storeName: null }),
    ]);
    expect(iso.stores.find((s) => s.store.placeId === HARBOR.placeId)).toMatchObject({ pricedLines: 1, completeTotal: 3 });
    expect(iso.stores.find((s) => s.store.placeId === CEDAR.placeId)).toMatchObject({
      pricedLines: 0, knownSubtotal: null, completeTotal: null,
      missingLines: [{ lineId: "l1", name: "Chickpeas", reason: "No price on file.", stale: false, otherCurrencies: [] }],
    });
    expect(iso.winner).toBeNull();

    const full = completeMultiStoreFixture();
    const won = compareAt(full.lines, full.stores, full.quotes);
    expect(won.winner).toEqual({
      kind: "cheapest", storeId: VALLEY.placeId, storeName: VALLEY.name, total: 13.25, savingsVsNext: 1.75,
    });
    expect(won.stores.map((s) => [s.store.placeId, s.oldestQuoteDays]))
      .toEqual([[VALLEY.placeId, 3], [CEDAR.placeId, 4], [HARBOR.placeId, 2]]);
    expect([0, 1, 4, null].map(formatQuoteAge)).toEqual([
      "Oldest price: today", "Oldest price: 1 day old", "Oldest price: 4 days old", "No fresh prices used",
    ]);

    const oId = idOf("ref-oats");
    const tied = compareAt(
      [sLine({ id: "l-oats", name: "Oats", identity: oId, needGrams: 500 })], [HARBOR, CEDAR],
      [quote("q1", identityKey(oId), HARBOR.placeId, 4), quote("q2", identityKey(oId), CEDAR.placeId, 4)],
    );
    expect(tied.winner).toEqual({
      kind: "tied", storeIds: [CEDAR.placeId, HARBOR.placeId], storeNames: [CEDAR.name, HARBOR.name], total: 4,
    });
  });

  it("excludes partial baskets, stale quotes (>30d), and mixed currencies from winners", () => {
    const fx = controlledMultiStoreFixture();
    const part = compareAt(fx.lines, fx.stores, fx.quotes);
    expect([part.winner, part.stores.map((s) => s.store.placeId)])
      .toEqual([null, [VALLEY.placeId, HARBOR.placeId, CEDAR.placeId]]);
    expect(part.stores[2]).toMatchObject({
      pricedLines: 2, totalLines: 3, knownSubtotal: 7, complete: false, completeTotal: null,
    });
    expect(part.stores[2].missingLines.map((m) => m.name)).toEqual(["Olive oil"]);
    expect(part.sharedLines).toEqual([
      { lineId: "l-chickpeas", name: "Chickpeas" }, { lineId: "l-pepper", name: "Red bell pepper" },
    ]);
    expect(part.sharedRanking).toEqual([
      { storeId: CEDAR.placeId, storeName: CEDAR.name, subtotal: 7 },
      { storeId: VALLEY.placeId, storeName: VALLEY.name, subtotal: 8.25 },
      { storeId: HARBOR.placeId, storeName: HARBOR.name, subtotal: 9.5 },
    ]);

    expect(STALE_AFTER_DAYS).toBe(30);
    const stale = compareAt([cLine()], [HARBOR, CEDAR], [
      quote("q-f", cKey, HARBOR.placeId, 3.5, { observedAt: "2026-12-10T10:00:00Z" }),
      quote("q-s", cKey, CEDAR.placeId, 1, { observedAt: "2026-11-11T10:00:00Z" }),
    ]);
    expect(stale).toMatchObject({ winner: null, hasStalePrices: true, sharedLines: [] });
    expect(stale.stores.find((s) => s.store.placeId === CEDAR.placeId)).toMatchObject({
      pricedLines: 0, knownSubtotal: null, staleLines: 1,
      missingLines: [expect.objectContaining({ name: "Chickpeas", stale: true, reason: "Only an old price is on file." })],
    });

    const oId = idOf("ref-oats");
    const lines = [cLine(), sLine({ id: "l2", name: "Oats", identity: oId, needGrams: 500 })];
    const quotes = [
      quote("q1", cKey, HARBOR.placeId, 3), quote("q2", identityKey(oId), HARBOR.placeId, 4),
      quote("q3", cKey, CEDAR.placeId, 2.5), quote("q4", identityKey(oId), CEDAR.placeId, 3.5, { currency: "EUR" }),
    ];
    const withUsd = compareAt(lines, [HARBOR, CEDAR], quotes);
    expect(withUsd).toMatchObject({
      mixedCurrency: true, currencies: ["EUR", "USD"], winner: null,
      sharedLines: [{ lineId: "l1", name: "Chickpeas" }],
    });
    expect(withUsd.stores.find((s) => s.store.placeId === CEDAR.placeId)!.missingLines[0])
      .toMatchObject({ name: "Oats", reason: "Priced in EUR, not USD.", otherCurrencies: ["EUR"] });
    expect(compareAt(lines, [HARBOR, CEDAR], quotes, { currency: null }))
      .toMatchObject({ mixedCurrency: true, currency: null, winner: null, sharedLines: [] });
  });

  it("handles zero stores, one store, partial reads, covered lines, and unpriced manual lines", () => {
    const l = cLine();
    const covered = sLine({ id: "l2", name: "Rice", identity: idOf("ref-rice"), needGrams: 500, confirmedStockGrams: 500 });
    const [q1, q2] = [quote("q1", cKey, HARBOR.placeId, 3), quote("q2", cKey, CEDAR.placeId, 2.5)];
    expect(compareAt([l, covered], [], [q1])).toMatchObject({ stores: [], totalLines: 1, winner: null });
    const one = compareAt([l], [HARBOR], [q1]);
    expect([one.stores.length, one.stores[0].completeTotal, one.winner]).toEqual([1, 3, null]);
    const partial = compareAt([l], [HARBOR, CEDAR], [q1, q2], { readComplete: false });
    expect(partial.winner).toBeNull();
    expect(partial.stores.every((s) => !s.complete && s.completeTotal === null)).toBe(true);
    const withManual = compareAt([l, sManual({ id: "m1", name: "Foil" })], [HARBOR, CEDAR], [q1, q2]);
    expect(withManual).toMatchObject({ winner: null, sharedLines: [{ lineId: "l1", name: "Chickpeas" }] });
    expect(withManual.stores.every((s) => s.pricedLines === 1 && s.totalLines === 2 && !s.complete)).toBe(true);
  });
});
