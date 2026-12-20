/** Shared wire contract for `POST /api/foods/signals` food-slate events. */
import { z } from "zod";
import { isFoodKey } from "@/lib/meals/food-key";
import { OCCASIONS } from "@/lib/meals/occasion";

export const SIGNAL_EVENTS_MAX = 20;
export const SIGNAL_SLATE_MAX = 8;
export const SIGNAL_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
export const SIGNAL_MAX_AHEAD_MS = 10 * 60 * 1000;
export const SIGNAL_BODY_MAX_BYTES = 48 * 1024;
export const PLAN_SHEET_RANKING_VERSION = "plan-sheet-v1";
export const SUGGESTION_CARD_RANKING_VERSION = "suggestion-card-v1";
export const SWAP_SHEET_RANKING_VERSION = "swap-sheet-v1";
export const SIGNAL_RANKING_VERSIONS: readonly string[] = [
  "o2.1", PLAN_SHEET_RANKING_VERSION, SUGGESTION_CARD_RANKING_VERSION, SWAP_SHEET_RANKING_VERSION,
];
export const SIGNAL_SURFACES = ["swap_sheet", "plan_sheet", "suggestion_card"] as const;
export const SIGNAL_KINDS = ["picked", "swapped_away", "not_this", "added"] as const;
export type SignalSurface = (typeof SIGNAL_SURFACES)[number];
export type SignalKind = (typeof SIGNAL_KINDS)[number];
export type RejectReason = "not_offered" | "unknown_key" | "version" | "stale" | "ahead" | "date";

const foodKey = z.string().max(160).refine(isFoodKey);
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d));

export const FoodSignalEvent = z.object({
  clientEventId: z.uuid(),
  slateId: z.uuid(),
  at: z.iso.datetime({ offset: true }),
  localDate,
  surface: z.enum(SIGNAL_SURFACES),
  kind: z.enum(SIGNAL_KINDS),
  occasion: z.enum(OCCASIONS as unknown as [string, ...string[]]),
  chosenKey: foodKey,
  offeredKeys: z.array(foodKey).min(1).max(SIGNAL_SLATE_MAX).refine((keys) => new Set(keys).size === keys.length),
  rankingVersion: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,31}$/),
}).strict();
export type FoodSignalEvent = z.infer<typeof FoodSignalEvent>;
export const FoodSignalBatch = z.object({ events: z.array(FoodSignalEvent).min(1).max(SIGNAL_EVENTS_MAX) }).strict();

export function signalRejection(
  event: FoodSignalEvent, now: number, issued: (key: string) => boolean,
): RejectReason | null {
  if (!event.offeredKeys.includes(event.chosenKey)) return "not_offered";
  if (!event.offeredKeys.every(issued)) return "unknown_key";
  if (!SIGNAL_RANKING_VERSIONS.includes(event.rankingVersion)) return "version";
  const at = Date.parse(event.at);
  if (at > now + SIGNAL_MAX_AHEAD_MS) return "ahead";
  if (at < now - SIGNAL_MAX_AGE_MS) return "stale";
  const utcDay = Date.parse(new Date(at).toISOString().slice(0, 10));
  return Math.abs(Date.parse(`${event.localDate}T00:00:00Z`) - utcDay) > 86_400_000 ? "date" : null;
}

export function partitionSignals(
  events: readonly FoodSignalEvent[], now: number, issued: (key: string) => boolean,
): { eligible: FoodSignalEvent[]; rejected: number } {
  const eligible = events.filter((event) => signalRejection(event, now, issued) === null);
  return { eligible, rejected: events.length - eligible.length };
}

export const signalRow = (e: FoodSignalEvent): Record<string, unknown> => ({
  client_event_id: e.clientEventId, slate_id: e.slateId, at: e.at, local_date: e.localDate,
  surface: e.surface, kind: e.kind, occasion: e.occasion, chosen_key: e.chosenKey,
  offered_keys: e.offeredKeys, ranking_version: e.rankingVersion,
});
