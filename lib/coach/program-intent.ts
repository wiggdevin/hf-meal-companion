// In-memory intent detection, handoff event, and session state for the training-program builder card.
import { questionOnly } from "@/lib/coach/source";
import { onAccountGone } from "@/lib/device/account";

const KIND = "program(?:me)?|routine|split|plan";
const TRAINING = "training|workout|strength|lifting|gym|fitness|exercise|running|cardio|mobility|muscle|hypertrophy";
/** "a beginner routine", "a 3 day workout plan". What comes between, and the word itself, decide if it is about training. */
const NEW_ONE = new RegExp(`\\b(?:build|make|create|design)\\s+(?:(?:me|us)\\s+)?(?:an?|another)\\s+((?:[\\w-]+\\s+){0,4}?)(${KIND}|workout)\\b(?!\\s+(?:meal|snack|shake|smoothie|drink|breakfast|lunch|dinner|recipe|bowl|food))`, "i");
const NAMED = new RegExp(`\\b(?:build|make|create|design)\\s+(?:(?:me|us|my)\\s+)?(?:new\\s+)?(?:${TRAINING})\\s+(?:${KIND})\\b`, "i");
const TRAINS = new RegExp(`\\b(?:${TRAINING})\\b`, "i");
const NOT_TRAINING = /\b(?:meals?|foods?|diet|eating|nutrition|breakfast|lunch|dinner|supper|snacks?|recipes?|grocer(?:y|ies)|shopping|sleep|bedtime|morning|evening)\b/i;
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

/** The person asks for a new training program. The builder covers the chat then, so a meal plan or "make my workout easier" is not enough.
 * What the question is about does not count: a recipe or a post can say "make this plan" too. */
export function isProgramBuilderIntent(message: string): boolean {
  const text = questionOnly(message);
  if (NAMED.test(text)) return true;
  const [, between, what] = NEW_ONE.exec(text) ?? [];
  if (!what || NOT_TRAINING.test(between)) return false;
  return !/^(?:plan|split)$/i.test(what) || TRAINS.test(between);
}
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
