const SHEET_CLOSE_KEY = "Escape";
export const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
export function isSheetCloseKey(key: string): boolean {
  return key === SHEET_CLOSE_KEY;
}
type Focusable = { focus: () => void };
export function nextTrapFocus<T extends Focusable>(
  focusable: readonly T[],
  current: T | null,
  shiftKey: boolean
): T | null {
  if (focusable.length === 0) return null;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!current || !focusable.includes(current)) return shiftKey ? last : first;
  if (shiftKey) return current === first ? last : null;
  return current === last ? first : null;
}
export function excludeElement<T>(focusable: readonly T[], toExclude: T | null): T[] {
  if (!toExclude) return [...focusable];
  return focusable.filter((el) => el !== toExclude);
}
type DialogScoped = { closest: (selector: string) => unknown };
export function keyBelongsTo(target: unknown, root: unknown): boolean {
  const scoped = target as Partial<DialogScoped> | null;
  if (!scoped || typeof scoped.closest !== "function") return true;
  const owner = scoped.closest('[role="dialog"]');
  return owner === null || owner === root;
}
