import { describe, expect, it } from "vitest";
import {
  adjustedPair, buildPairingTable, PAIR_CO_TARGET_WEIGHT, PAIR_FLOOR, PAIR_JEV_TARGET_WEIGHT, PAIR_WEIGHTS,
  PAIRING_CURATED_SHA256, pairingIndex, pairKey, pairWithFeatures,
} from "@/lib/foods/pairing/table";
import { PAIR_FLOOR as MEALS_FLOOR } from "@/lib/meals/affinity";
import { pairingText } from "@/scripts/pairing/artifact-io";
import { curatedHash } from "@/scripts/pairing/pairs";
import { prng } from "@/scripts/priors/metrics";
import { CO_FEATURES, CO_TABLE, COMMITTED_TABLE as ct, COMMITTED_TABLE_TEXT as ctText, PAIRS } from "./_pairing_helpers";
describe("pairing formula, floor, and zero-weight shipping", () => {
  it("uses meal floor, keeps exclusions untouched, clamps scored pairs, and adjusts history B", () => {
    expect(PAIR_FLOOR).toBe(MEALS_FLOOR);
    const w = { co: 0.2, jev: 0.15, comp: 0.05 }, r = prng(7);
    for (const f of [{ co: 1, jev: 1, comp: 1 }, { co: 0 }, {}]) expect(pairWithFeatures(0.1, f, w)).toBe(0.1);
    for (let i = 0; i < 5000; i += 1) {
      const v = pairWithFeatures(PAIR_FLOOR + r() * (1 - PAIR_FLOOR), { co: r(), jev: r(), comp: r() }, { co: r(), jev: r(), comp: r() });
      expect(v >= PAIR_FLOOR && v <= 1).toBe(true);
    }
    expect(pairWithFeatures(0.32, { co: 0 }, { co: 1, jev: 0, comp: 0 })).toBe(PAIR_FLOOR);
    const excluded = PAIRS.filter((p) => p.b < PAIR_FLOOR), idx = pairingIndex(ct);
    expect(excluded.length).toBeGreaterThan(100);
    for (const p of excluded) {
      expect([idx.has(pairKey(p.anchor, p.side, p.template)), adjustedPair(idx, ct, p.anchor, p.side, p.template, p.b)])
        .toEqual([false, p.b]);
    }
    expect(CO_TABLE.rows.length).toBeGreaterThan(1000);
    for (const row of CO_TABLE.rows) {
      expect(row.pair).toBeGreaterThanOrEqual(PAIR_FLOOR);
      expect(row.pair).toBe(pairWithFeatures(row.b, { co: row.co, jev: row.jev, comp: row.comp }, CO_TABLE.weights));
    }
    const pIdx = pairingIndex(CO_TABLE), row = CO_TABLE.rows.find((it) => it.b < 0.85)!;
    expect(adjustedPair(pIdx, CO_TABLE, row.anchor, row.side, row.template, 0.85))
      .toBe(pairWithFeatures(0.85, { co: row.co }, CO_TABLE.weights));
    expect(adjustedPair(pIdx, CO_TABLE, "no-family", "rice", "main", 0.6)).toBe(0.6);
  });
  it("pins curated hash, ships Jev/co at 0 with identical bytes, and preserves curated scores", () => {
    const jev = new Map(PAIRS.slice(0, 500).map((p) => [pairKey(p.anchor, p.side, p.template), 0.9] as const));
    expect([PAIR_WEIGHTS.jev, PAIR_JEV_TARGET_WEIGHT, ct.weights.jev, PAIR_WEIGHTS.co, PAIR_CO_TARGET_WEIGHT, ct.weights.co, ct.rows])
      .toEqual([0, 0.15, 0, 0, 0.2, 0, []]);
    expect([ct.absent.includes("jev"), ct.absent.includes("co"), ct.rows.some((r) => r.jev !== undefined)]).toEqual([true, true, false]);
    const base = pairingText(buildPairingTable(PAIRS, { co: null, jev: null, comp: null }));
    const withCo = pairingText(buildPairingTable(PAIRS, { co: CO_FEATURES, jev: null, comp: null }));
    const withJev = pairingText(buildPairingTable(PAIRS, { co: CO_FEATURES, jev, comp: null }));
    expect([withJev, withCo, ctText, curatedHash(PAIRS), CO_FEATURES.size > 1000])
      .toEqual([withCo, base, base, PAIRING_CURATED_SHA256, true]);
    const w = { ...PAIR_WEIGHTS, jev: PAIR_JEV_TARGET_WEIGHT }, idx = pairingIndex(ct);
    expect(pairingText(buildPairingTable(PAIRS, { co: CO_FEATURES, jev, comp: null }, w)))
      .not.toBe(pairingText(buildPairingTable(PAIRS, { co: CO_FEATURES, jev: null, comp: null }, w)));
    const lamb = PAIRS.find((p) => p.anchor === "lamb" && p.side === "couscous-cooked" && p.template === "main")!;
    expect([lamb.b, CO_FEATURES.get(pairKey("lamb", "couscous-cooked", "main")),
      adjustedPair(idx, ct, "lamb", "couscous-cooked", "main", lamb.b)]).toEqual([1, 0, 1]);
    for (const p of PAIRS) expect(adjustedPair(idx, ct, p.anchor, p.side, p.template, p.b)).toBe(p.b);
    expect(adjustedPair(pairingIndex(CO_TABLE), CO_TABLE, "lamb", "couscous-cooked", "main", 1)).toBe(0.8);
  });
});
