/** Canonical JSON snapshot of a SlotOverride (including mutationId) for Undo equality checks. Pure. */
import type { SlotOverride } from "@/lib/types";

export function slotState(override: SlotOverride | null | undefined): string {
  if (!override) return "null";
  const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
    : v !== null && typeof v === "object"
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>)
        .filter(([, val]) => val !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, val]) => [k, sorted(val)]))
      : v;
  return JSON.stringify(sorted({
    baseMealId: override.baseMealId ?? null, components: override.components ?? [], title: override.title ?? null,
    followPlan: override.followPlan === true, time: override.time ?? null, added: override.added === true,
    removed: override.removed === true, cleared: override.cleared === true, mutationId: override.mutationId ?? null,
  }));
}
