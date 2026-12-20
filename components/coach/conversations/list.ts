import type { ThreadSummary } from "@/lib/coach-client";
export type ThreadGroup = "Today" | "This week" | "Earlier" | "No messages yet";
export const GROUP_ORDER: readonly ThreadGroup[] = ["Today", "This week", "Earlier", "No messages yet"];
const dayNum = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000;
const daysBetween = (at: Date, now: Date) => dayNum(now) - dayNum(at);
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const activeAt = (t: ThreadSummary) => {
  const d = t.lastMessageAt ? new Date(t.lastMessageAt) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
export const titleOf = (t: Pick<ThreadSummary, "title">) => t.title?.trim() || "Untitled chat";
export function groupOf(thread: ThreadSummary, now: Date): ThreadGroup {
  const at = activeAt(thread); if (!at) return "No messages yet";
  const days = daysBetween(at, now); return days <= 0 ? "Today" : days < 7 ? "This week" : "Earlier";
}
export function relativeTime(thread: ThreadSummary, now: Date): string {
  const at = activeAt(thread); if (!at) return "";
  const days = daysBetween(at, now);
  if (days <= 0) {
    const mins = Math.floor((now.getTime() - at.getTime()) / 60_000);
    return mins < 1 ? "Now" : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h`;
  }
  if (days === 1) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, days < 7 ? { weekday: "short" }
    : at.getFullYear() === now.getFullYear() ? { day: "numeric", month: "short" }
      : { day: "numeric", month: "short", year: "numeric" }).format(at);
}
function inOrder(needle: string, hay: string): boolean {
  for (let start = hay.indexOf(needle[0]); start >= 0; start = hay.indexOf(needle[0], start + 1)) {
    let at = start, ok = true;
    for (const ch of needle.slice(1)) {
      at = hay.indexOf(ch, at + 1);
      if (at < 0 || at - start + 1 > needle.length + 2) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}
export function fuzzyScore(query: string, text: string): number | null {
  const words = fold(query).split(/\s+/).filter(Boolean); if (!words.length) return 0;
  const hay = fold(text); let score = 0;
  for (const w of words) {
    const i = hay.indexOf(w);
    if (i === 0 || (i > 0 && /\W/.test(hay[i - 1]))) score += 3;
    else if (i > 0) score += 2;
    else if (w.length >= 3 && inOrder(w, hay)) score += 1;
    else return null;
  }
  return score;
}
export const filterThreads = (threads: readonly ThreadSummary[], query: string) => !query.trim() ? [...threads]
  : threads.map((thread, index) => ({ thread, index, score: fuzzyScore(query, titleOf(thread)) }))
    .filter((r): r is { thread: ThreadSummary; index: number; score: number } => r.score !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index).map((r) => r.thread);
export const groupThreads = (threads: readonly ThreadSummary[], now: Date) =>
  GROUP_ORDER.map((group) => ({ group, threads: threads.filter((t) => groupOf(t, now) === group) })).filter((s) => s.threads.length > 0);
