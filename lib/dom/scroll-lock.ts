type ScrollTarget = { style: { overflow: string } };
let lockCount = 0;
let restoreValue = "";
export function lockBodyScroll(body: ScrollTarget): () => void {
  if (lockCount === 0) {
    restoreValue = body.style.overflow;
    body.style.overflow = "hidden";
  }
  lockCount += 1;
  let released = false;
  return function unlockBodyScroll() {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) {
      body.style.overflow = restoreValue;
    }
  };
}
export function __resetScrollLockForTests(): void {
  lockCount = 0;
  restoreValue = "";
}
