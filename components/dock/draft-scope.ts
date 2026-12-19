"use client";

import { useCallback, useRef } from "react";
import type { ChatScope } from "@/components/dock/chat-scope";

/** Locks the draft scope when typing begins so navigation does not re-target an in-progress ask. */
export function useDraftScope(here: () => ChatScope) {
  const held = useRef<ChatScope | null>(null);
  const onDraft = useCallback((begun: boolean) => { held.current = begun ? (held.current ?? here()) : null; }, [here]);
  const scopeToOpen = useCallback((own: boolean): ChatScope => (own ? here() : (held.current ?? here())), [here]);
  return { onDraft, scopeToOpen };
}
