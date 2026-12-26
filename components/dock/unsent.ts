import { useSyncExternalStore } from "react";
import type { ChatScope } from "@/components/dock/chat-scope";
import type { AskSource } from "@/lib/coach/source";

/** The words left in the box of Dash, and the page they were last written on. Dash over a page and `/coach` share them. */
let left: { words: string; about: ChatScope | null } = { words: "", about: null };
/** What the next question is about, when Dash was opened from a recipe, a post or a meal. */
let source: AskSource | null = null;
const listeners = new Set<() => void>();
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export const attachedSource = () => source;
export const attachSource = (next: AskSource | null) => {
  if (next === source) return;
  source = next; for (const listener of listeners) listener();
};
export const useAttachedSource = () => useSyncExternalStore(listen, attachedSource, () => null);

export const unsentWords = () => left;
/** Words that did not change stay about the page they were written on, wherever Dash is opened next. */
export const keepUnsent = (words: string, about: ChatScope) => { if (words !== left.words) left = { words, about }; };
export const clearUnsent = () => { left = { words: "", about: null }; attachSource(null); };
