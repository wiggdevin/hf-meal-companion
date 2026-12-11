/**
 * The store picks an earlier build kept in this browser (`shopping-picked-stores:<account id>`).
 * Saved stores now live on the account (Phase 20 2a, spec D3): this file only reads the old key so
 * the picks can be sent up once, and removes it after the server has answered 200. It never writes it.
 */
import { MAX_STORES } from "@/lib/shopping/build-flow";

export type LegacyPick = { id: string | null; name: string };

const key = (accountId: string): string => `shopping-picked-stores:${accountId}`;

/** The picks this browser holds for the account (a bare name has `id: null`), at most five. */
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

/** Drops the old copy. Call it only after the import answered 200. */
export function clearLegacyPicks(accountId: string): void {
  try { window.localStorage.removeItem(key(accountId)); } catch { /* storage blocked */ }
}
