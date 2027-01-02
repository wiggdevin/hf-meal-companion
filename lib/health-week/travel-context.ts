/** Opt-in account-scoped travel equipment preferences, period history, and return-to-training ramp.
 * Kept outside strict Snapshot so older strict snapshot readers stay 100% compatible. */
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import type { Snapshot } from "./schema";

export type TravelEquipment = "bodyweight" | "dumbbells" | "hotel_gym";

export type PeriodHistoryEntry = {
  kind: "away" | "light" | "break";
  from: string;
  through: string;
  equipment?: TravelEquipment;
  endedEarly?: boolean;
};

export type TravelContext = {
  equipment: TravelEquipment;
  history: PeriodHistoryEntry[];
};

const KEY = "routine:travel-context";
const MAX_HISTORY = 8;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isEquipment = (v: unknown): v is TravelEquipment =>
  v === "bodyweight" || v === "dumbbells" || v === "hotel_gym";

const validEntry = (v: unknown): v is PeriodHistoryEntry => {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const r = v as Record<string, unknown>;
  return (r.kind === "away" || r.kind === "light" || r.kind === "break")
    && typeof r.from === "string" && ISO_DATE.test(r.from)
    && typeof r.through === "string" && ISO_DATE.test(r.through)
    && r.from <= r.through
    && (r.equipment === undefined || isEquipment(r.equipment));
};

export function readTravelContext(h: AccountHandle | null): TravelContext {
  if (!h || !isCurrent(h)) return { equipment: "bodyweight", history: [] };
  try {
    const raw = readAccountItem(h, KEY);
    if (!raw) return { equipment: "bodyweight", history: [] };
    const parsed = JSON.parse(raw) as { equipment?: unknown; history?: unknown };
    return {
      equipment: isEquipment(parsed?.equipment) ? parsed.equipment : "bodyweight",
      history: Array.isArray(parsed?.history) ? parsed.history.filter(validEntry).slice(0, MAX_HISTORY) : [],
    };
  } catch {
    return { equipment: "bodyweight", history: [] };
  }
}

export function saveTravelEquipment(h: AccountHandle, equipment: TravelEquipment): TravelContext | null {
  if (!isCurrent(h)) return null;
  const current = readTravelContext(h);
  const next: TravelContext = { ...current, equipment };
  return writeAccountItem(h, KEY, JSON.stringify(next)) ? next : null;
}

export function recordPeriodHistory(h: AccountHandle, entry: PeriodHistoryEntry): TravelContext | null {
  if (!isCurrent(h)) return null;
  const current = readTravelContext(h);
  if (!validEntry(entry)) return current;
  const key = `${entry.kind}:${entry.from}:${entry.through}`;
  const deduped = [entry, ...current.history.filter((e) => `${e.kind}:${e.from}:${e.through}` !== key)].slice(0, MAX_HISTORY);
  const next: TravelContext = { ...current, history: deduped };
  return writeAccountItem(h, KEY, JSON.stringify(next)) ? next : null;
}

export type ReturnRampPlan = {
  sessions: number;
  endedOn: string;
  kind: "away" | "break";
  summary: string;
};

/** Conservative 2-session return-to-training ramp after an away or break period ends.
 * Clears once 2 sessions are completed after `endedOn` (or after 14 days). */
export function returnRampGuidance(
  history: readonly PeriodHistoryEntry[],
  active: Snapshot["temporary"],
  today: string,
  completedSessionDates: readonly string[] = [],
): ReturnRampPlan | null {
  if (active && today >= active.from && today <= active.through) return null;
  const candidates = [
    ...(active && active.through < today ? [{ kind: active.kind, from: active.from, through: active.through }] : []),
    ...history,
  ]
    .filter((e): e is PeriodHistoryEntry & { kind: "away" | "break" } =>
      (e.kind === "away" || e.kind === "break") && e.through < today)
    .sort((a, b) => b.through.localeCompare(a.through));
  const latest = candidates[0];
  if (!latest) return null;
  const daysSince = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${latest.through}T00:00:00Z`)) / 86_400_000);
  if (daysSince < 1 || daysSince > 14) return null;
  const sessionsSince = completedSessionDates.filter((d) => d > latest.through && d <= today).length;
  const remaining = Math.max(0, 2 - sessionsSince);
  if (remaining === 0) return null;
  return {
    sessions: remaining,
    endedOn: latest.through,
    kind: latest.kind,
    summary: `Ease back over your next ${remaining} ${remaining === 1 ? "session" : "sessions"}: hold or trim load by 10–15%, keep 2–3 reps in reserve, and check how joints feel before adding weight.`,
  };
}

export const TRAVEL_MEAL_TIPS = [
  "Pick simple protein staples that fit your food rules first, so travel days stay predictable.",
  "Pair hotel or restaurant mains with a fruit, salad, or simple carb rather than skipping meals.",
  "Keep hydration steady on travel days; use rest-day meal targets on long transit days.",
] as const;

/** Optional user-initiated privacy-respecting map search link — never requests or shares device GPS coordinates. */
export function nearbyGymSearchUrl(query = "gym near me"): string {
  return `https://duckduckgo.com/?q=${encodeURIComponent(query.trim() || "gym near me")}&iaxm=maps`;
}
