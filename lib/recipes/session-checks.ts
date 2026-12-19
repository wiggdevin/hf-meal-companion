import { accountKey, currentAccountOrNull } from "@/lib/device/account";

export function recipeChecksKey(revisionId: string): string | null {
  const h = currentAccountOrNull();
  return h === null ? null : accountKey(h, `recipe-checks:${revisionId}`);
}
export function readRecipeChecks(revisionId: string): number[] {
  const key = recipeChecksKey(revisionId);
  if (key === null) return [];
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter((v): v is number => typeof v === "number") : [];
  } catch { return []; }
}
export function writeRecipeChecks(revisionId: string, checked: readonly number[]): void {
  const key = recipeChecksKey(revisionId);
  if (key !== null) try { sessionStorage.setItem(key, JSON.stringify(checked)); } catch { /* optional */ }
}
