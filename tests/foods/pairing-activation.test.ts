import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { loadPairing } from "@/lib/foods/pairing/artifacts";
import { activationViolations, assertActivationAuthorized } from "@/lib/foods/pairing/gate";
import type { ActivationEvidence } from "@/lib/foods/pairing/schema";
import { buildPairingTable, PAIR_CO_TARGET_WEIGHT, PAIR_COMP_TARGET_WEIGHT, PAIR_JEV_TARGET_WEIGHT, PAIR_WEIGHTS,
  type PairingTable } from "@/lib/foods/pairing/table";
import { buildPairing } from "@/scripts/pairing/build";
import { checkActivation, readPairingArtifacts } from "@/scripts/pairing/check-pairing";
import { PASSING_EVIDENCE } from "@/tests/helpers/pairing-evidence";
import { CO_TABLE, COMMITTED_MANIFEST as man, COMMITTED_TABLE as ct, keyedPairs, pairingCheckout, PAIRS } from "./_pairing_helpers";
import { tempDirs } from "./_priors_helpers";

const committed = readPairingArtifacts(), mkDir = tempDirs("w1c-activation-");
const co = (t: PairingTable, activation: Record<string, ActivationEvidence> = {}) => pairingCheckout(mkDir, t, { activation });
const compT = buildPairingTable(PAIRS, { co: null, jev: null, comp: keyedPairs(0.9) }, { ...PAIR_WEIGHTS, comp: PAIR_COMP_TARGET_WEIGHT });
const jevT = buildPairingTable(PAIRS, { co: null, jev: keyedPairs(0.9), comp: null }, { ...PAIR_WEIGHTS, jev: PAIR_JEV_TARGET_WEIGHT });
describe("pairing activation invariant", () => {
  it("ships no active term, refuses active builds/rows, and refuses unauthorized tables even when hashes match", () => {
    expect([ct.weights, ct.rows, man.activation, activationViolations(ct, man), checkActivation(committed)])
      .toEqual([{ co: 0, jev: 0, comp: 0 }, [], {}, [], []]);
    for (const w of [{ co: PAIR_CO_TARGET_WEIGHT }, { comp: PAIR_COMP_TARGET_WEIGHT }, { jev: PAIR_JEV_TARGET_WEIGHT }]) {
      expect(() => buildPairing(mkDir(), { weights: { ...PAIR_WEIGHTS, ...w } })).toThrow(/activation refused/);
    }
    expect(CO_TABLE.rows.length).toBeGreaterThan(1000);
    for (const [t, re] of [[CO_TABLE, /co: weight 0.2 with rows/], [compT, /comp: weight 0.05 with rows/],
      [jevT, /jev: weight 0.15 with rows/]] as const) {
      expect(() => assertActivationAuthorized(t, man)).toThrow(re);
      expect(loadPairing(co(t))).toEqual({ refused: "activation_unauthorized" });
    }
    const noRep: ActivationEvidence = { ...PASSING_EVIDENCE, replay: null };
    expect(loadPairing(co(CO_TABLE, { co: noRep }))).toEqual({ refused: "activation_unauthorized" });
    expect(activationViolations(CO_TABLE, { activation: { co: noRep } }).join()).toMatch(/no W8 replay-lift record/);
    const cal = PASSING_EVIDENCE.calibration!, rep = PASSING_EVIDENCE.replay!;
    const bad = (c: ActivationEvidence["calibration"], r = rep): ActivationEvidence => ({ ...PASSING_EVIDENCE, calibration: c, replay: r });
    for (const ev of [bad({ ...cal, brier: 0.2 }), bad({ ...cal, ece: 0.06 }), bad({ ...cal, rawBrier: 0.155 }),
      bad({ ...cal, holdoutPairs: 399 }), bad({ ...cal, status: "failed" }), bad(null),
      bad(cal, { ...rep, ndcg5GainLo: 0 }), bad(cal, { ...rep, implausibleRateDelta: 0.01 })]) {
      expect(activationViolations(CO_TABLE, { activation: { co: ev } })).not.toEqual([]);
    }
    expect([loadPairing(co(compT, { co: PASSING_EVIDENCE })), loadPairing(co(jevT, { co: PASSING_EVIDENCE }))])
      .toEqual([{ refused: "activation_unauthorized" }, { refused: "activation_unauthorized" }]);
    expect("table" in loadPairing(co(CO_TABLE, { co: PASSING_EVIDENCE }))).toBe(true);
    expect(activationViolations({ weights: { ...PAIR_WEIGHTS, ctx: 0.15 }, rows: [] } as unknown as PairingTable, man).join())
      .toMatch(/ctx: weight 0.15/);
  });
});
