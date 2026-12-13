/** Asks the dock to open the chat over this page. The dock answers by cancelling the event; with no
 *  dock to answer (or on /coach), the asker opens the chat page instead. The question itself is
 *  parked first (`queueCoachDockText`), never carried here. */
export const ASK_IN_PAGE_EVENT = "dash:ask-in-page";

export function askInPage(): boolean {
  return !window.dispatchEvent(new Event(ASK_IN_PAGE_EVENT, { cancelable: true }));
}
