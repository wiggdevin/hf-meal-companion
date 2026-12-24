import type { PlanPreview } from "./planner";
import type { ShoppingLine } from "./types";

export type ProposedLine = ShoppingLine & { retained?: true };
export function preserveEditedLines(
  existing: readonly ShoppingLine[],
  proposed: readonly ShoppingLine[],
): { lines: ProposedLine[]; retained: ShoppingLine[] } {
  const next = new Set(proposed.filter((l) => l.origin === "plan").map((l) => l.id));
  const retained = existing.filter((l) => l.origin === "plan" && !next.has(l.id) && (l.checked || l.pinned || Boolean(l.note)));
  return { lines: [...proposed, ...retained.map((l) => ({ ...l, retained: true as const }))], retained };
}
/**
 * A bought mark stays while the need does not grow. Once days have passed, their share of the bought food no longer
 * counts for the days left, so name each marked item that this plan needs more of.
 */
export function boughtButShort(
  existing: readonly ShoppingLine[], preview: Pick<PlanPreview, "shopping" | "replenishment">, from: string,
): string[] {
  const names = new Map(preview.shopping.lines.map((l) => [l.id, l.name])), old = new Map(existing.map((l) => [l.id, l.sources]));
  const marked = [
    ...preview.shopping.lines.filter((l) => l.origin === "plan" && l.checked).map((l) => ({ ...l, lineId: l.id, until: "9999" })),
    ...preview.replenishment.filter((r) => r.window.startDate < from && from <= r.window.endDate)
      .flatMap((r) => r.lines.filter((l) => l.checked).map((l) => ({ ...l, until: r.window.endDate }))),
  ];
  const short = new Map<string, number>();
  for (const { lineId, needGrams, confirmedStockGrams, until } of marked) {
    const left = (old.get(lineId) ?? []).filter((s) => s.localDate >= from && s.localDate <= until);
    if (needGrams === null || left.some((s) => s.requiredGrams === null)) continue;
    const more = Math.min(needGrams - left.reduce((sum, s) => sum + s.requiredGrams!, 0), needGrams - (confirmedStockGrams ?? 0));
    if (more >= 1) short.set(lineId, Math.max(more, short.get(lineId) ?? 0));
  }
  return [...short].map(([id, more]) => `${names.get(id)} is marked bought, but this plan needs about ${Math.ceil(more)} g more.`);
}
