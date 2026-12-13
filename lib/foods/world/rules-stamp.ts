/**
 * JG-002: what the server judged a Dash answer's foods under, sent with the answer and checked by
 * the phone when the person taps (lib/coach/plan-food-recheck.ts). Both counters, because a rule
 * moves only `rulesVersion` and a corrected label moves only `evidenceVersion`; and the next
 * instant a dated rule opens, closes or expires, because that moves neither.
 *
 * `ruleBoundaryAt` is null when no dated rule is coming. A stamp whose boundary is missing or does
 * not parse is no stamp at all: the person is asked to ask again.
 *
 * Pure. No I/O.
 */
import { parseRulesToken, type RulesToken } from "@/lib/foods/world/freshness";

export type RulesStamp = RulesToken & Readonly<{ ruleBoundaryAt: string | null }>;

export function parseRulesStamp(raw: unknown): RulesStamp | null {
  const token = parseRulesToken(raw);
  if (!token) return null;
  const at = (raw as { ruleBoundaryAt?: unknown }).ruleBoundaryAt;
  if (at === null) return { ...token, ruleBoundaryAt: null };
  return typeof at === "string" && Number.isFinite(Date.parse(at)) ? { ...token, ruleBoundaryAt: at } : null;
}

/** True from the stamped boundary on: a dated rule changed since the foods were judged. */
export const pastBoundary = (stamp: RulesStamp, now = Date.now()): boolean =>
  stamp.ruleBoundaryAt !== null && now >= Date.parse(stamp.ruleBoundaryAt);
