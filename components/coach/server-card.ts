import { CUISINE_LABELS, type CuisineKey } from "@/lib/profile/cuisines";
import type { CoachUndoCard } from "@/lib/coach/undo-types";
/** `what`: the change in words, for a card that has none of its own. */
export type ServerCard = { card: CoachUndoCard; createdAt: string; what?: string };
export function changeTime(createdAt: string): string | null {
  const at = new Date(createdAt);
  return Number.isNaN(at.getTime()) ? null : new Intl.DateTimeFormat("en-GB", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(at);
}
export function serverLines(server: ServerCard): { name: string; grams: number | null }[] {
  if (server.card.type === "receipt") return server.card.lines.map((l) => ({ name: l.name ?? "Unnamed food", grams: l.grams }));
  if (server.card.type === "taste") {
    const labels = [
      ...server.card.added.dislikes.map((k) => (k.startsWith("t:") || k.startsWith("f:") ? k.slice(2) : k)),
      ...server.card.added.cuisines.map((k) => (CUISINE_LABELS as Record<string, string>)[k as CuisineKey] ?? k),
    ];
    if (labels.length) return labels.map((name) => ({ name, grams: null }));
  }
  const time = changeTime(server.createdAt);
  return time ? [{ name: time, grams: null }] : [];
}
