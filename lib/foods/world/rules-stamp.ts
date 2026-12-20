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
