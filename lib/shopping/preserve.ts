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
