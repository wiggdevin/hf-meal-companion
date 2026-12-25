import type { ChatScope } from "@/components/dock/chat-scope";
import type { AskSource } from "@/lib/coach/source";

export const OPEN_COACH_EVENT = "dash:open";
type CoachPageName = Extract<ChatScope, { kind: "page" }>["page"];
/** `prompt` waits in the box, or goes at once with `send`. `page` is what the question is about; without it, the page on screen.
 * `source` is what was asked about: Dash shows it with questions to tap, and it goes with the next one. */
export type OpenCoach = { prompt?: string; send?: boolean; page?: CoachPageName; source?: AskSource };
/** Opens Dash over the page. False when no dock is on screen (sign-in, setup, `/coach` itself): go to `/coach` instead. */
export const openCoach = (ask: OpenCoach = {}): boolean =>
  !window.dispatchEvent(new CustomEvent<OpenCoach>(OPEN_COACH_EVENT, { cancelable: true, detail: ask }));
