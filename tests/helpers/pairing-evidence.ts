/** Test-only passing calibration/replay evidence for the W1c activation gate. */
import type { ActivationEvidence } from "@/lib/foods/pairing/schema";

export const PASSING_EVIDENCE: ActivationEvidence = {
  calibration: { status: "passed", holdoutPairs: 412, brier: 0.15, ece: 0.03, rawBrier: 0.19, report: "test-only" },
  replay: { ndcg5Gain: 0.02, ndcg5GainLo: 0.004, implausibleRateDelta: 0, days: 60, report: "test-only" },
};
