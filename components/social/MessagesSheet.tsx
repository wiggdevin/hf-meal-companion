"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ThreadSheet } from "@/components/social/CommentsSheet";
import { classifyThreadError, getMessages, sendMessage, type ConversationSummary } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import type { SocialMessageView, SocialPostView, SocialProfilePublic } from "@/lib/social/types";

export default function MessagesSheet({
  initialSharedPost = null, initialRecipient = null, onClose,
}: {
  initialSharedPost?: SocialPostView | null; initialRecipient?: SocialProfilePublic | null; onClose: () => void;
}) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeId, setActiveId] = useState<string | undefined>(undefined);
  const [messages, setMessages] = useState<SocialMessageView[]>([]);
  const [recipientHandle, setRecipientHandle] = useState(initialRecipient?.handle ?? "");
  const [draft, setDraft] = useState(
    initialSharedPost ? `Check out this post: ${initialSharedPost.caption.slice(0, 60)}` : "",
  );
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restricted, setRestricted] = useState(false);
  const requestKey = activeId ?? "__initial__";

  const applyErr = (cause: unknown, fallback: string) => {
    const r = classifyThreadError(cause, "Messages", fallback);
    if (r.restricted) { setRestricted(true); setError(null); } else setError(r.message);
  };

  useEffect(() => {
    let live = true;
    // A post with nobody chosen for it opens no thread, or Send would deliver it to whoever wrote last.
    void getMessages(activeId, initialRecipient?.publicProfileId ?? (initialSharedPost ? null : undefined))
      .then((res) => {
        if (!live) return;
        setRestricted(false); setConversations(res.conversations); setMessages(res.messages); setError(null);
        if (!activeId && res.activeConversationId) setActiveId(res.activeConversationId);
      })
      .catch((c) => { if (live) applyErr(c, "Could not load messages."); })
      .finally(() => { if (live) setLoadedKey(requestKey); });
    return () => { live = false; };
  }, [activeId, initialRecipient, initialSharedPost, requestKey]);

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    const targetHandle = recipientHandle.trim().replace(/^@/, "");
    if (!trimmed || sending) return;
    if (!activeId && !initialRecipient && !targetHandle) {
      setError("Pick a conversation or enter a @handle to message."); return;
    }
    setSending(true); setError(null);
    try {
      const res = await sendMessage({
        conversationId: activeId,
        recipientProfileId: !activeId ? initialRecipient?.publicProfileId : undefined,
        recipientHandle: !activeId && !initialRecipient ? targetHandle : undefined,
        body: trimmed, sharedPostId: initialSharedPost?.id ?? null,
      });
      setMessages((prev) => [...prev, res.message]);
      setActiveId(res.message.conversationId);
      setDraft((now) => (now.trim() === trimmed ? "" : now)); // More can be typed while a message is on its way.
    } catch (c) { applyErr(c, "Could not send message."); } finally { setSending(false); }
  }

  return (
    <ThreadSheet
      title="Direct messages" subtitle="1:1 encouragement & shared recipes · 4.5+ JADOS standard" onClose={onClose}
      restricted={restricted} error={error} loading={loadedKey !== requestKey} empty={messages.length === 0}
      emptyText="No messages yet. Start a 1:1 thread below." inputId="dm-draft" label="Message"
      placeholder="Write a kind message…" draft={draft} onDraft={setDraft} submitLabel="Send message"
      sending={sending} onSubmit={(e) => { void handleSend(e); }}
      extraFooter={!activeId && !initialRecipient ? (
        <Field
          id="dm-recipient-handle" label="Recipient @handle" value={recipientHandle}
          onChange={(e) => setRecipientHandle(e.target.value)} placeholder="e.g. chef_alex" disabled={sending}
        />
      ) : undefined}
    >
      {initialSharedPost && (
        <div className="rounded-[16px] bg-fog p-3">
          <p className="m-0 text-tiny text-muted">Sharing post by @{initialSharedPost.author.handle}</p>
          <p className="m-0 text-caption font-medium text-charcoal">{initialSharedPost.caption.slice(0, 90)}</p>
        </div>
      )}
      {conversations.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Conversations">
          {conversations.map((conv) => (
            <Button
              key={conv.conversationId} variant={conv.conversationId === activeId ? "secondary" : "tertiary"} size="sm"
              aria-pressed={conv.conversationId === activeId}
              disabled={sending} // The answer opens the thread it was sent to, so a draft for someone else would go there.
              onClick={() => {
                // The thread on the screen must not stay under another person's name while theirs loads, or fails to.
                if (conv.conversationId !== activeId) setMessages([]);
                setActiveId(conv.conversationId); setRecipientHandle(conv.peer.handle);
              }}
            >
              @{conv.peer.handle}
            </Button>
          ))}
        </div>
      )}
      {messages.length > 0 && (
        <ul className="m-0 flex flex-col gap-2 p-0">
          {messages.map((m) => (
            <li key={m.id} className="flex flex-col gap-1 rounded-[16px] bg-fog p-3">
              <span className="text-tiny font-semibold text-charcoal">
                {m.senderDisplayName} <span className="font-normal text-muted">@{m.senderHandle}</span>
              </span>
              <p className="m-0 text-body-md text-graphite">{m.body}</p>
            </li>
          ))}
        </ul>
      )}
    </ThreadSheet>
  );
}
