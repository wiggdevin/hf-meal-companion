/**
 * Local intent detection, handoff event, and per-thread session memory for the
 * inline "Build a Training Program" client card (Track 3, Blueprint §4.3).
 *
 * Writes nothing to network or storage; state lives only in session memory keyed
 * by thread id.
 */

export const PROGRAM_INTENT_RE =
  /\b(build|make|create).{0,20}(program|plan|routine|workout)/i;

export const OPEN_PROGRAM_BUILDER_EVENT = "coach:open-program-builder";

export type ProgramBuilderSource = {
  title?: string;
};

export type BuilderSessionState = {
  open: boolean;
  done: boolean;
  undone: boolean;
  source?: ProgramBuilderSource;
};

const NEW_THREAD_KEY = "__new__";
const CLOSED_SESSION: BuilderSessionState = { open: false, done: false, undone: false };
const sessions = new Map<string, BuilderSessionState>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function threadKey(threadId: string | null | undefined): string {
  return threadId && threadId.trim() ? threadId : NEW_THREAD_KEY;
}

/** True when user-sent text asks Dash to build, make, or create a training program/plan/routine/workout. */
export function isProgramBuilderIntent(text: string): boolean {
  return PROGRAM_INTENT_RE.test(text);
}

/** Extracts a `Source · <title>` attachment line from AskDash handoff or message text. */
export function extractSourceTitle(text: string): string | null {
  const match = /(?:^|\n)Source\s*·\s*([^\n]+)/.exec(text);
  const title = match?.[1]?.trim();
  return title ? title : null;
}

/** Splits an optional trailing `Source · …` footer from message content for mono presentation. */
export function splitSourceLine(content: string): { body: string; sourceLine: string | null } {
  const match = /\n+(Source\s*·\s*[^\n]+)\s*$/.exec(content);
  if (!match) return { body: content, sourceLine: null };
  return {
    body: content.slice(0, match.index),
    sourceLine: match[1].trim(),
  };
}

/** Opens the inline ProgramBuilderSlot in the active coach surface without sending a network turn. */
export function openProgramBuilder(source?: ProgramBuilderSource): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_PROGRAM_BUILDER_EVENT, { detail: { source } }));
}

export function readBuilderSession(threadId: string | null | undefined): BuilderSessionState {
  return sessions.get(threadKey(threadId)) ?? CLOSED_SESSION;
}

export function writeBuilderSession(
  threadId: string | null | undefined,
  next: BuilderSessionState,
): void {
  sessions.set(threadKey(threadId), next);
  notify();
}

export function clearBuilderSession(threadId?: string | null): void {
  if (threadId === undefined) {
    sessions.clear();
    notify();
    return;
  }
  sessions.delete(threadKey(threadId));
  notify();
}

export function subscribeBuilderSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function closedBuilderSession(): BuilderSessionState {
  return CLOSED_SESSION;
}
