"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Sheet from "@/components/Sheet";
import { classifyThreadError, getComments, LAUNCH_RESTRICTED_COPY, postComment } from "@/components/social/social-client";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import type { SocialCommentView, SocialPostView } from "@/lib/social/types";

export function ThreadSheet({
  title, subtitle, onClose, restricted, error, loading, empty, emptyText,
  inputId, label, placeholder, draft, onDraft, submitLabel, sending, onSubmit, extraFooter, children,
}: {
  title: string; subtitle: string; onClose: () => void; restricted: boolean; error: string | null;
  loading: boolean; empty: boolean; emptyText: string; inputId: string; label: string; placeholder: string;
  draft: string; onDraft: (v: string) => void; submitLabel: string; sending: boolean;
  onSubmit: (e: FormEvent) => void; extraFooter?: ReactNode; children: ReactNode;
}) {
  return (
    <Sheet
      title={title} subtitle={subtitle} onClose={onClose}
      footer={restricted ? undefined : (
        <form onSubmit={onSubmit} className="flex flex-col gap-2">
          {extraFooter}
          <label htmlFor={inputId} className="text-caption text-muted">{label}</label>
          <textarea
            id={inputId} rows={2} value={draft} onChange={(e) => onDraft(e.target.value)} placeholder={placeholder}
            className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted"
          />
          <Button type="submit" variant="primary" block disabled={!draft.trim() || sending} status={sending ? "pending" : "idle"}>
            {submitLabel}
          </Button>
        </form>
      )}
    >
      <div className="flex flex-col gap-3">
        {restricted ? <Notice tone="info" title={LAUNCH_RESTRICTED_COPY} /> : (
          <>
            {error && <Notice tone="error" title={error} />}
            {/* With nothing in the thread, what picks one (chips, the post being shared) still shows. */}
            {loading ? <p role="status" className="m-0 text-caption text-muted">{`Loading ${title.toLowerCase()}…`}</p>
              : <>{empty && <p className="m-0 text-caption text-muted">{emptyText}</p>}{children}</>}
          </>
        )}
      </div>
    </Sheet>
  );
}

export default function CommentsSheet({
  post, onClose, onCommentAdded,
}: { post: SocialPostView; onClose: () => void; onCommentAdded: (postId: string) => void }) {
  const [comments, setComments] = useState<SocialCommentView[]>([]);
  const [loadedPostId, setLoadedPostId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restricted, setRestricted] = useState(false);

  const applyErr = (cause: unknown, fallback: string) => {
    const r = classifyThreadError(cause, "Comments", fallback);
    if (r.restricted) { setRestricted(true); setError(null); } else setError(r.message);
  };

  useEffect(() => {
    let live = true;
    void getComments(post.id)
      .then((res) => { if (live) { setRestricted(false); setComments(res.items); setError(null); } })
      .catch((c) => { if (live) applyErr(c, "Could not load comments."); })
      .finally(() => { if (live) setLoadedPostId(post.id); });
    return () => { live = false; };
  }, [post.id]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true); setError(null);
    try {
      const res = await postComment(post.id, { body: trimmed });
      setComments((prev) => [...prev, res.comment]);
      setDraft((now) => (now.trim() === trimmed ? "" : now)); onCommentAdded(post.id);
    } catch (c) { applyErr(c, "Could not post comment."); } finally { setSubmitting(false); }
  }

  return (
    <ThreadSheet
      title="Comments" subtitle={`@${post.author.handle} · ${post.caption.slice(0, 56)}`} onClose={onClose}
      restricted={restricted} error={error} loading={loadedPostId !== post.id} empty={comments.length === 0}
      emptyText="No comments yet. Start the thread." inputId="comment-draft" label="Add a supportive comment"
      placeholder="Share encouragement or ask about the recipe…" draft={draft} onDraft={setDraft}
      submitLabel="Post comment" sending={submitting} onSubmit={(e) => { void handleSubmit(e); }}
    >
      {comments.length > 0 && (
        <ul className="m-0 flex flex-col gap-2 p-0">
          {comments.map((c) => (
            <li key={c.id} className="flex flex-col gap-1 rounded-[16px] bg-fog p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-caption font-semibold text-charcoal">
                  {c.author.displayName} <span className="font-normal text-muted">@{c.author.handle}</span>
                </span>
                <Tag tone={c.author.tribe === "sweet" ? "yellow" : "olive"}>{c.author.tribe === "sweet" ? "Sugar" : "Salt"}</Tag>
              </div>
              <p className="m-0 text-body-md text-graphite">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
    </ThreadSheet>
  );
}
