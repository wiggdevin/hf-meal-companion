/** Deterministic tick-freeze mutation IDs so unticking undoes only the tick's own freeze. Pure. */
import type { SlotId, SlotOverride } from "@/lib/types";

function fnv(text: string, basis: number): number {
  let hash = basis >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul((hash ^ text.charCodeAt(i)) >>> 0, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function tickMutationId(date: string, slot: SlotId, eatenAt: string): string {
  const text = `tick:${date}:${slot}:${eatenAt}`;
  const raw = [0x811c9dc5, 0x050c5d1f, 0x2b7f3a91, 0x6a09e667].map((b) => fnv(text, b).toString(16).padStart(8, "0")).join("");
  return [
    raw.slice(0, 8), raw.slice(8, 12), `8${raw.slice(13, 16)}`,
    `${((parseInt(raw[16]!, 16) & 0x3) | 0x8).toString(16)}${raw.slice(17, 20)}`, raw.slice(20, 32),
  ].join("-");
}

export function frozenTick(
  previous: SlotOverride | undefined,
  generated: { baseMealId: string; title: string; components: SlotOverride["components"] },
  mutationId: string,
): SlotOverride {
  const { followPlan: _f, ...saved } = previous ?? { baseMealId: null, components: [] };
  void _f;
  return { ...saved, baseMealId: generated.baseMealId, title: generated.title, components: generated.components, mutationId };
}

export function unfreezeOnUntick(
  override: SlotOverride | undefined, date: string, slot: SlotId, stamps: readonly (string | undefined)[],
): SlotOverride | undefined {
  if (!override || override.followPlan || override.cleared || override.removed
    || !override.baseMealId?.startsWith("suggested:") || !override.mutationId) return override;
  if (!stamps.some((s) => !!s && tickMutationId(date, slot, s) === override.mutationId)) return override;
  return followsPlan(override) ?? undefined;
}

/** The planned meal again, with the time and the place that the slot had. */
export const followsPlan = (override: SlotOverride | undefined): SlotOverride | null =>
  !override?.time && !override?.added ? null : {
    baseMealId: null, components: [], followPlan: true,
    ...(override.time ? { time: override.time } : {}), ...(override.added ? { added: true } : {}),
  };
