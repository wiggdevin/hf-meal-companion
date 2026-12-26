import type { ChatScope } from "@/components/dock/chat-scope";

export const OPEN_COACH_EVENT = "dash:open";
type CoachPageName = Extract<ChatScope, { kind: "page" }>["page"];
/** `prompt` waits in the box, or goes at once with `send`. `page` is what the question is about; without it, the page on screen. */
export type OpenCoach = { prompt?: string; send?: boolean; page?: CoachPageName };
/** Opens Dash over the page. False when no dock is on screen (sign-in, setup, `/coach` itself): go to `/coach` instead. */
export const openCoach = (ask: OpenCoach = {}): boolean =>
  !window.dispatchEvent(new CustomEvent<OpenCoach>(OPEN_COACH_EVENT, { cancelable: true, detail: ask }));
