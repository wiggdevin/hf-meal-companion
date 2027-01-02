import type { Snapshot } from "./schema";

type Plan = Pick<Snapshot, "temporary" | "adjustment">;
export type TemporaryPeriod = NonNullable<Snapshot["temporary"]>;

export function temporaryOn(s: Plan | null | undefined, date: string) {
  const t = s?.temporary;
  return t && date >= t.from && date <= t.through ? t : undefined;
}

export function temporaryStatus(
  s: Pick<Snapshot, "temporary"> | null | undefined,
  today: string,
): { state: "active" | "upcoming" | "ended"; period: TemporaryPeriod } | null {
  const t = s?.temporary;
  if (!t) return null;
  if (today < t.from) return { state: "upcoming", period: t };
  if (today <= t.through) return { state: "active", period: t };
  return { state: "ended", period: t };
}

export function overlapsTemporary(
  a: Pick<TemporaryPeriod, "from" | "through"> | null | undefined,
  b: Pick<TemporaryPeriod, "from" | "through">,
): boolean {
  if (!a) return false;
  return a.from <= b.through && b.from <= a.through;
}

export function effortOn(s: Plan | null | undefined, date: string) {
  const single = s?.adjustment?.date === date ? s.adjustment.mode : null;
  const period = temporaryOn(s, date);
  if (period?.kind === "break") return "rest";
  return single ?? (period ? "easy" : null);
}
