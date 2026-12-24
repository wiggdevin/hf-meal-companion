// In-memory intent detection, handoff event, and session state for the training-program builder card.
import { onAccountGone } from "@/lib/device/account";

export const PROGRAM_INTENT_RE = /\b(build|make|create).{0,20}(program|plan|routine|workout)/i;
export const OPEN_PROGRAM_BUILDER_EVENT = "coach:open-program-builder";
export type ProgramBuilderSource = { title?: string };
/** `undo` is the committed program's own Undo, gone once used; `note` is what it answered, `partly` that a routine did not come back. */
export type BuilderSessionState = {
  open: boolean; done: boolean; undone: boolean; partly?: boolean; source?: ProgramBuilderSource;
  undo?: () => Promise<{ undid: "all" | "part" | "none"; message: string }>; note?: string;
};

const CLOSED_SESSION: BuilderSessionState = { open: false, done: false, undone: false };
const sessions = new Map<string, BuilderSessionState>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };
const threadKey = (threadId: string | null | undefined) => (threadId?.trim() ? threadId : "__new__");

export const isProgramBuilderIntent = (text: string): boolean => PROGRAM_INTENT_RE.test(text);
export const extractSourceTitle = (text: string): string | null => /(?:^|\n)Source\s*·\s*([^\n]+)/.exec(text)?.[1]?.trim() || null;
export function splitSourceLine(content: string): { body: string; sourceLine: string | null } {
  const match = /\n+(Source\s*·\s*[^\n]+)\s*$/.exec(content);
  return match ? { body: content.slice(0, match.index), sourceLine: match[1].trim() } : { body: content, sourceLine: null };
}
export function openProgramBuilder(source?: ProgramBuilderSource): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_PROGRAM_BUILDER_EVENT, { detail: { source } }));
}
export const readBuilderSession = (threadId: string | null | undefined): BuilderSessionState =>
  sessions.get(threadKey(threadId)) ?? CLOSED_SESSION;
export const writeBuilderSession = (threadId: string | null | undefined, next: BuilderSessionState): void => {
  sessions.set(threadKey(threadId), next); notify();
};
export const clearBuilderSession = (threadId?: string | null): void => {
  if (threadId === undefined) sessions.clear(); else sessions.delete(threadKey(threadId));
  notify();
};
let newChat: { id: string | null } = { id: null };
/** The chat that work on a card began in. A new chat gets its `id` when it is saved, so read it when the work is done. */
export const builderChat = (threadId: string | null): { readonly id: string | null } => (threadId === null ? newChat : { id: threadId });
/** The new chat was saved as `id`, and its open card goes with it. */
export const moveBuilderSession = (id: string): void => {
  const card = readBuilderSession(null);
  if (card.open) sessions.set(id, card);
  newChat.id = id; newChat = { id: null };
  clearBuilderSession(null);
};
// The cards name one person's week. They go when that person signs out.
onAccountGone(() => clearBuilderSession());
export const subscribeBuilderSession = (listener: () => void): (() => void) => {
  listeners.add(listener); return () => { listeners.delete(listener); };
};
export const closedBuilderSession = (): BuilderSessionState => CLOSED_SESSION;
