import type { ChatScope } from "@/components/dock/chat-scope";

/** The words left in the box of Dash, and the page they were last written on. Dash over a page and `/coach` share them. */
let left: { words: string; about: ChatScope | null } = { words: "", about: null };

export const unsentWords = () => left;
/** Words that did not change stay about the page they were written on, wherever Dash is opened next. */
export const keepUnsent = (words: string, about: ChatScope) => { if (words !== left.words) left = { words, about }; };
export const clearUnsent = () => { left = { words: "", about: null }; };
