const SECOND_PRESS_MS = 400;
let guarding: (() => void) | null = null;
/** The key that pressed the last button may still be down, or come down twice. That is not a press of the button that took the focus. */
function ignoreSecondPress(): void {
  guarding?.();
  const from = performance.now();
  const onKey = (e: KeyboardEvent) => {
    const press = e.key === "Enter" || e.key === " ";
    if (press && (e.repeat || performance.now() - from < SECOND_PRESS_MS)) e.preventDefault(); else guarding?.();
  };
  document.addEventListener("keydown", onKey, true);
  guarding = () => { document.removeEventListener("keydown", onKey, true); guarding = null; };
}
/** The button that was pressed has gone, or is about to: the focus goes on to `to`. Someone who has moved on meanwhile is left where they
 *  are, and only a keyboard scrolls the page. */
export function focusAfter(pressed: Element, to: HTMLElement | null | undefined): void {
  const at = document.activeElement;
  if (!to || (at !== null && at !== document.body && at !== pressed)) return;
  ignoreSecondPress();
  to.focus({ preventScroll: true }); if (to.matches(":focus-visible")) to.scrollIntoView?.({ block: "nearest" });
}
