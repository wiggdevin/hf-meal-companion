/** Pure monotonic rules/evidence freshness token checks. */
export type RulesToken = Readonly<{ rulesVersion: number; evidenceVersion: number }>;
export type FreshnessVerdict = { fresh: true } | { fresh: false; reason: "offline" | "stale" | "unstamped" };

const counter = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

export function parseRulesToken(raw: unknown): RulesToken | null {
  if (!raw || typeof raw !== "object") return null;
  const { rulesVersion, evidenceVersion } = raw as Record<string, unknown>;
  return counter(rulesVersion) && counter(evidenceVersion) ? { rulesVersion, evidenceVersion } : null;
}

export const sameRulesToken = (a: RulesToken | null, b: RulesToken | null): boolean =>
  a !== null && b !== null && a.rulesVersion === b.rulesVersion && a.evidenceVersion === b.evidenceVersion;

export function freshness(admittedUnder: RulesToken | null, current: RulesToken | null): FreshnessVerdict {
  if (current === null) return { fresh: false, reason: "offline" };
  if (admittedUnder === null) return { fresh: false, reason: "unstamped" };
  return sameRulesToken(admittedUnder, current) ? { fresh: true } : { fresh: false, reason: "stale" };
}
