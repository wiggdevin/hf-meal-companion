import { accountKey, type AccountHandle } from "@/lib/device/account";
export type AppliedNoop = "present" | "capped" | "mixed";
export type UndoneNoop = "repeat" | "gone";
export type StoredTasteChips = {
  actionId: string; dislikes: string[]; cuisines: string[];
  status: "pending" | "applied" | "undone"; noop?: AppliedNoop | UndoneNoop;
};
export const tasteChipsStorageKey = (h: AccountHandle, id: string) => accountKey(h, `taste-chips:${id}`);
export function readStoredTasteChips(h: AccountHandle | null, id: string): StoredTasteChips | null {
  if (!h) return null;
  try {
    const raw = localStorage.getItem(tasteChipsStorageKey(h, id));
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<StoredTasteChips>;
    return typeof p.actionId === "string" && Array.isArray(p.dislikes) && Array.isArray(p.cuisines)
      && (p.status === "pending" || p.status === "applied" || p.status === "undone") ? (p as StoredTasteChips) : null;
  } catch { return null; }
}
export function writeStoredTasteChips(h: AccountHandle | null, id: string, value: StoredTasteChips): void {
  if (!h) return;
  try { localStorage.setItem(tasteChipsStorageKey(h, id), JSON.stringify(value)); } catch { /* ignore */ }
}
