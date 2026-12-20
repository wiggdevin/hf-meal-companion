/** Morning weigh-in input validation (matching health_weigh_in bounds) and synchronous save guard. */
import { lbToKg } from "@/lib/health/units";

export const WEIGHT_INVALID_MESSAGE = "Enter a weight greater than 0.";
export const WEIGHT_RANGE_MESSAGE = "That weight looks wrong. Check it and try again.";

export function parseWeightInput(raw: string): { valid: true; lb: number } | { valid: false; message: string } {
  const lb = parseFloat(raw);
  if (!Number.isFinite(lb) || lb <= 0) return { valid: false, message: WEIGHT_INVALID_MESSAGE };
  const kg = lbToKg(lb);
  return kg < 20 || kg > 400 ? { valid: false, message: WEIGHT_RANGE_MESSAGE } : { valid: true, lb };
}

export function createSaveGuard() {
  let held = false;
  return {
    claim: () => (held ? false : ((held = true), true)),
    release: () => { held = false; },
  };
}
