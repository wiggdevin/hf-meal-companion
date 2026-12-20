export function selectionHaptic(): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try { navigator.vibrate(8); } catch { /* Device policy may disable vibration. */ }
}
export const COMMIT_SUCCESS_PATTERN = [25, 70, 50, 80, 80, 160, 60, 220, 45, 290, 30, 380, 20, 478, 12];
export function commitSuccessHaptic(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
  try { return navigator.vibrate(COMMIT_SUCCESS_PATTERN); }
  catch { return false;  }
}
export const CONFIRM_PATTERN = [14, 60, 22];
export function confirmHaptic(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
  try { return navigator.vibrate(CONFIRM_PATTERN); }
  catch { return false;  }
}
