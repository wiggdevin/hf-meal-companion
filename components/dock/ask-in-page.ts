export const ASK_IN_PAGE_EVENT = "dash:ask-in-page";
export const askInPage = (): boolean => !window.dispatchEvent(new Event(ASK_IN_PAGE_EVENT, { cancelable: true }));
