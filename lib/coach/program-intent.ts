// In-memory intent detection, handoff event, and session state for the training-program builder card.
import { onAccountGone } from "@/lib/device/account";

const PROGRAM_INTENT_RE = /\b(build|make|create)[^|\n]{0,20}(program|plan|routine|workout)/i;
const FOOD = "(?:meals?|food|diet|eating|nutrition|breakfasts?|brunch|lunch(?:es)?|dinners?|supper|snacks?|recipes?|cooking|grocery|shopping|calories?|macros?|protein|carbs?|keto|vegan|smoothies?|shakes?)";
/** Plans that are about food, by the words right beside them: "a dinner plan", "a plan for lunch", "a pre-workout snack". */
const FOOD_PLAN_RE = new RegExp(`\\b${FOOD}(?:[ -](?!(?:and|or|workout|training|gym)\\b)[\\w'’-]+)?[ -](?:plan|program|routine)s?\\b`
  + `|\\b(?:plan|program|routine)s? (?:for|of|to) (?:(?:my|the|a|more|some) )?(?:${FOOD}|eat|cook)\\b|\\bworkout(?: day)? ${FOOD}(?: plan)?\\b`, "gi");
export const OPEN_PROGRAM_BUILDER_EVENT = "coach:open-program-builder";
export type ProgramBuilderSource = { title?: string };
/** `undo` is the committed program's own Undo, gone once it can do no more; `note` is what it answered, `partly` that a routine did not come back. */
export type BuilderSessionState = {
  open: boolean; done: boolean; undone: boolean; partly?: boolean; source?: ProgramBuilderSource;
  undo?: () => Promise<{ undid: "all" | "part" | "none"; message: string; again?: true }>; note?: string;
};
/** The chat that a card belongs to. A new chat is its own key, and gets its `id` when it is saved. */
export type BuilderChat = { id: string | null };

const CLOSED_SESSION: BuilderSessionState = { open: false, done: false, undone: false };
const sessions = new Map<string | BuilderChat, BuilderSessionState>();
let newChat: BuilderChat = { id: null };
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const keyOf = (chat: BuilderChat | string | null | undefined) =>
  typeof chat === "object" && chat ? chat.id ?? chat : chat?.trim() ? chat : newChat;

/** A request to build a training program. A food plan in the message is not one, and it leaves a training plan beside it alone. */
export const isProgramBuilderIntent = (text: string): boolean => PROGRAM_INTENT_RE.test(
  text.replaceAll("|", " ").replace(FOOD_PLAN_RE, "|").replace(/\| (?=(?:and|or|plus)\b)/g, ""));
export const extractSourceTitle = (text: string): string | null => /(?:^|\n)Source\s*·\s*([^\n]+)/.exec(text)?.[1]?.trim() || null;
export function splitSourceLine(content: string): { body: string; sourceLine: string | null } {
  const match = /\n+(Source\s*·\s*[^\n]+)\s*$/.exec(content);
  return match ? { body: content.slice(0, match.index), sourceLine: match[1].trim() } : { body: content, sourceLine: null };
}
export function openProgramBuilder(source?: ProgramBuilderSource): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_PROGRAM_BUILDER_EVENT, { detail: { source } }));
}
export const readBuilderSession = (chat: BuilderChat | string | null | undefined): BuilderSessionState =>
  sessions.get(keyOf(chat)) ?? CLOSED_SESSION;
export const writeBuilderSession = (chat: BuilderChat | string | null | undefined, next: BuilderSessionState): void => {
  sessions.set(keyOf(chat), next); notify();
};
export const clearBuilderSession = (): void => { sessions.clear(); newChat = { id: null }; notify(); };
/** The chat that work begins in. Keep it until the work is done: the new chat on the screen can be another one by then. */
export const builderChat = (threadId: string | null): BuilderChat => (threadId === null ? newChat : { id: threadId });
/** The new chat `from` was saved as `id`, and its open card goes with it. */
export const moveBuilderSession = (id: string, from: BuilderChat = newChat): void => {
  const card = sessions.get(from);
  if (card?.open) sessions.set(id, card);
  sessions.delete(from); from.id = id;
  if (from === newChat) newChat = { id: null };
  notify();
};
/** The coach closed before the first answer of the new chat `from`. The next new chat is another one, with a card of its own. */
export const leaveNewChat = (from: BuilderChat): void => { if (from === newChat) { newChat = { id: null }; notify(); } };
/** That first answer never came, so the chat is still a new one. Its card is back, unless the new chat now has one. */
export const returnToNewChat = (chat: BuilderChat): void => {
  if (chat.id === null && !readBuilderSession(null).open) { newChat = chat; notify(); }
};
// The cards name one person's week. They go when that person signs out.
onAccountGone(() => clearBuilderSession());
export const subscribeBuilderSession = (listener: () => void): (() => void) => {
  listeners.add(listener); return () => { listeners.delete(listener); };
};
export const closedBuilderSession = (): BuilderSessionState => CLOSED_SESSION;
