"use client";

import { useEffect, useState, type FormEvent } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { formatUnknownError } from "@/lib/errors/user-message";
import {
  LAUNCH_RESTRICTED_COPY,
  getMessages,
  isLaunchRestrictedError,
  isQualityGateError,
  sendMessage,
  type ConversationSummary,
} from "@/components/social/social-client";
import {
  JADAS_QUALITY_GATE_MESSAGE,
  type SocialMessageView,
  type SocialPostView,
  type SocialProfilePublic,
} from "@/lib/social/types";

export default function MessagesSheet({
  initialSharedPost = null,
  initialRecipient = null,
  onClose,
}: {
  initialSharedPost?: SocialPostView | null;
  initialRecipient?: SocialProfilePublic | null;
  onClose: () => void;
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
  const [launchRestricted, setLaunchRestricted] = useState(false);
  const requestKey = activeId ?? "__initial__";
  const loading = loadedKey !== requestKey;

  useEffect(() => {
    let live = true;
    void getMessages(activeId)
      .then((res) => {
        if (!live) return;
        setLaunchRestricted(false);
        setConversations(res.conversations);
        setMessages(res.messages);
        setError(null);
        if (!activeId && res.activeConversationId && !initialRecipient) {
          setActiveId(res.activeConversationId);
        }
      })
      .catch((cause) => {
        if (!live) return;
        if (isLaunchRestrictedError(cause)) {
          setLaunchRestricted(true);
          setError(null);
          return;
        }
        setError(formatUnknownError(cause, { subject: "Messages", fallback: "Could not load messages." }));
      })
      .finally(() => {
        if (live) setLoadedKey(requestKey);
      });
    return () => { live = false; };
  }, [activeId, initialRecipient, requestKey]);

  async function handleSend(event: FormEvent) {
    event.preventDefault();
    const trimmed = draft.trim();
    const targetHandle = recipientHandle.trim().replace(/^@/, "");
    if (!trimmed || sending) return;
    if (!activeId && !initialRecipient && !targetHandle) {
      setError("Pick a conversation or enter a @handle to message.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      const res = await sendMessage({
        conversationId: activeId,
        recipientProfileId: !activeId ? initialRecipient?.publicProfileId : undefined,
        recipientHandle: !activeId && !initialRecipient ? targetHandle : undefined,
        body: trimmed,
        sharedPostId: initialSharedPost?.id ?? null,
      });
      setMessages((prev) => [...prev, res.message]);
      setActiveId(res.message.conversationId);
      setDraft("");
    } catch (cause) {
      if (isLaunchRestrictedError(cause)) {
        setLaunchRestricted(true);
        setError(null);
      } else if (isQualityGateError(cause)) {
        setError(cause.message || JADAS_QUALITY_GATE_MESSAGE);
      } else {
        setError(formatUnknownError(cause, { subject: "Messages", fallback: "Could not send message." }));
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet
      title="Direct messages"
      subtitle="1:1 encouragement & shared recipes · 4.5+ JADOS standard"
      onClose={onClose}
      footer={
        launchRestricted ? undefined : (
          <form onSubmit={(e) => { void handleSend(e); }} className="flex flex-col gap-2">
            {!activeId && !initialRecipient && (
              <Field
                id="dm-recipient-handle"
                label="Recipient @handle"
                value={recipientHandle}
                onChange={(e) => setRecipientHandle(e.target.value)}
                placeholder="e.g. chef_alex"
              />
            )}
            <label htmlFor="dm-draft" className="text-caption text-muted">
              Message
            </label>
            <textarea
              id="dm-draft"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a kind message…"
              className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted"
            />
            <Button
              type="submit"
              variant="primary"
              block
              disabled={!draft.trim() || sending}
              status={sending ? "pending" : "idle"}
            >
              Send message
            </Button>
          </form>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {launchRestricted ? (
          <Notice tone="info" title={LAUNCH_RESTRICTED_COPY} />
        ) : (
          <>
            {error && <Notice tone="error" title={error} />}
            {initialSharedPost && (
              <div className="rounded-[16px] bg-fog p-3">
                <p className="m-0 text-tiny text-muted">Sharing post by @{initialSharedPost.author.handle}</p>
                <p className="m-0 text-caption font-medium text-charcoal">
                  {initialSharedPost.caption.slice(0, 90)}
                </p>
              </div>
            )}
            {conversations.length > 0 && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Conversations">
                {conversations.map((conv) => (
                  <Button
                    key={conv.conversationId}
                    variant={conv.conversationId === activeId ? "secondary" : "tertiary"}
                    size="sm"
                    onClick={() => {
                      setActiveId(conv.conversationId);
                      setRecipientHandle(conv.peer.handle);
                    }}
                  >
                    @{conv.peer.handle}
                  </Button>
                ))}
              </div>
            )}
            {loading ? (
              <p role="status" className="m-0 text-caption text-muted">Loading messages…</p>
            ) : messages.length === 0 ? (
              <p className="m-0 text-caption text-muted">
                No messages yet. Start a 1:1 thread below.
              </p>
            ) : (
              <ul className="m-0 flex flex-col gap-2 p-0">
                {messages.map((msg) => (
                  <li key={msg.id} className="flex flex-col gap-1 rounded-[16px] bg-fog p-3">
                    <span className="text-tiny font-semibold text-charcoal">
                      {msg.senderDisplayName} <span className="font-normal text-muted">@{msg.senderHandle}</span>
                    </span>
                    <p className="m-0 text-body-md text-graphite">{msg.body}</p>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
