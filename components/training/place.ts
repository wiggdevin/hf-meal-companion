/** The button that was pressed has gone, or is about to: the focus goes on to `to`. Someone who has moved on meanwhile is left where they
 *  are, and only a keyboard scrolls the page. */
export function focusAfter(pressed: Element, to: HTMLElement | null | undefined): void {
  const at = document.activeElement;
  if (!to || (at !== null && at !== document.body && at !== pressed)) return;
  to.focus({ preventScroll: true }); if (to.matches(":focus-visible")) to.scrollIntoView?.({ block: "nearest" });
}
