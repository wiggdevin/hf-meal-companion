"use client";

import { useEffect, useState, type FormEvent } from "react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import {
  LAUNCH_RESTRICTED_COPY,
  getComments,
  isLaunchRestrictedError,
  isQualityGateError,
  postComment,
} from "@/components/social/social-client";
import { JADAS_QUALITY_GATE_MESSAGE, type SocialCommentView, type SocialPostView } from "@/lib/social/types";
import { formatUnknownError } from "@/lib/errors/user-message";

export default function CommentsSheet({
  post,
  onClose,
  onCommentAdded,
}: {
  post: SocialPostView;
  onClose: () => void;
  onCommentAdded: (postId: string) => void;
}) {
  const [comments, setComments] = useState<SocialCommentView[]>([]);
  const [loadedPostId, setLoadedPostId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launchRestricted, setLaunchRestricted] = useState(false);
  const loading = loadedPostId !== post.id;

  useEffect(() => {
    let live = true;
    void getComments(post.id)
      .then((res) => {
        if (!live) return;
        setLaunchRestricted(false);
        setComments(res.items);
        setError(null);
      })
      .catch((cause) => {
        if (!live) return;
        if (isLaunchRestrictedError(cause)) {
          setLaunchRestricted(true);
          setError(null);
          return;
        }
        setError(formatUnknownError(cause, { subject: "Comments", fallback: "Could not load comments." }));
      })
      .finally(() => {
        if (live) setLoadedPostId(post.id);
      });
    return () => { live = false; };
  }, [post.id]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await postComment(post.id, { body: trimmed });
      setComments((prev) => [...prev, res.comment]);
      setDraft("");
      onCommentAdded(post.id);
    } catch (cause) {
      if (isLaunchRestrictedError(cause)) {
        setLaunchRestricted(true);
        setError(null);
      } else if (isQualityGateError(cause)) {
        setError(cause.message || JADAS_QUALITY_GATE_MESSAGE);
      } else {
        setError(formatUnknownError(cause, { subject: "Comments", fallback: "Could not post comment." }));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Sheet
      title="Comments"
      subtitle={`@${post.author.handle} · ${post.caption.slice(0, 56)}`}
      onClose={onClose}
      footer={
        launchRestricted ? undefined : (
          <form onSubmit={(e) => { void handleSubmit(e); }} className="flex flex-col gap-2">
            <label htmlFor="comment-draft" className="text-caption text-muted">
              Add a supportive comment
            </label>
            <textarea
              id="comment-draft"
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Share encouragement or ask about the recipe…"
              className="well min-h-11 w-full bg-transparent p-3 text-body-md text-charcoal outline-none placeholder:text-muted"
            />
            <Button
              type="submit"
              variant="primary"
              block
              disabled={!draft.trim() || submitting}
              status={submitting ? "pending" : "idle"}
            >
              Post comment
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
            {loading ? (
              <p role="status" className="m-0 text-caption text-muted">Loading comments…</p>
            ) : comments.length === 0 ? (
              <p className="m-0 text-caption text-muted">No comments yet. Start the thread.</p>
            ) : (
              <ul className="m-0 flex flex-col gap-2 p-0">
                {comments.map((comment) => (
                  <li key={comment.id} className="flex flex-col gap-1 rounded-[16px] bg-fog p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-caption font-semibold text-charcoal">
                        {comment.author.displayName} <span className="font-normal text-muted">@{comment.author.handle}</span>
                      </span>
                      <Tag tone={comment.author.tribe === "sweet" ? "yellow" : "olive"}>
                        {comment.author.tribe === "sweet" ? "Sugar" : "Salt"}
                      </Tag>
                    </div>
                    <p className="m-0 text-body-md text-graphite">{comment.body}</p>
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
