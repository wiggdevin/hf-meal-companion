"use client";

import { useCallback, useRef } from "react";
import type { ChatScope } from "@/components/dock/chat-scope";

/**
 * The ask field stays mounted across pages, so a half-typed question can outlive the page it is
 * about. It keeps the scope (and the viewed day) it was begun with until the box is empty again:
 * sent, cleared or deleted. Moving to another page never changes what the question is about.
 */
export function useDraftScope(here: () => ChatScope) {
  const held = useRef<ChatScope | null>(null);
  /** The field reports whether it holds words; only the first words fix the scope. */
  const onDraft = useCallback((begun: boolean) => {
    if (!begun) held.current = null;
    else held.current ??= here();
  }, [here]);
  /** The scope a chat opens with. `own` is a question with its own subject (a card's "Send to
   *  Dash"): it opens on the page's scope, and a draft left in the box joins that chat. */
  const scopeToOpen = useCallback((own: boolean): ChatScope => {
    const scope = own ? here() : held.current ?? here();
    if (held.current) held.current = scope;
    return scope;
  }, [here]);
  return { onDraft, scopeToOpen };
}
