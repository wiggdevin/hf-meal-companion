import { MAX_STORES } from "@/lib/shopping/build-flow";

export type LegacyPick = { id: string | null; name: string };
const key = (accountId: string) => `shopping-picked-stores:${accountId}`;

export function legacyPicks(accountId: string): LegacyPick[] {
  try {
    const raw = window.localStorage.getItem(key(accountId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((entry): LegacyPick[] => {
      if (typeof entry === "string") return entry.trim() ? [{ id: null, name: entry }] : [];
      if (entry && typeof entry === "object" && typeof (entry as LegacyPick).name === "string") {
        const { id, name } = entry as LegacyPick;
        return name.trim() ? [{ id: typeof id === "string" && id ? id : null, name }] : [];
      }
      return [];
    }).slice(0, MAX_STORES);
  } catch { return []; }
}
export function clearLegacyPicks(accountId: string): void {
  try { window.localStorage.removeItem(key(accountId)); } catch { /* storage blocked */ }
}
