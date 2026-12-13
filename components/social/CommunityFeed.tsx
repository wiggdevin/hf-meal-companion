"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Flag, Pause, Play, ShieldBan, Volume2, VolumeX } from "lucide-react";
import Button from "@/components/ui/Button";
import { Kit, Icon, Avatar, Art, Runner } from "@/components/jados/Kit";
import AskDash from "@/components/jados/AskDash";
import PostLike from "@/components/jados/PostLike";
import EmptyState from "@/components/ui/EmptyState";
import KcalText from "@/components/ui/KcalText";
import Tag from "@/components/ui/Tag";
import type { SocialPostView } from "@/lib/social/types";

function formatCostCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)} / meal`;
}

function FeedVideoPlayer({
  post,
  active,
}: {
  post: SocialPostView;
  active: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !active) return;
    el.muted = muted;
    if (paused) {
      el.pause();
    } else {
      void el.play().catch(() => {});
    }
  }, [active, muted, paused]);

  if (!post.mediaUrl) return null;

  return (
    <div className="reel-player">
      {active ? (
        <video
          ref={videoRef}
          src={post.mediaUrl}
          poster={post.posterUrl ?? undefined}
          onDurationChange={(event) => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          autoPlay
          muted={muted}
          loop
          playsInline
          aria-label={`Video post by @${post.author.handle}`}
          className="portrait"
        />
      ) : (
        <div
          className="flex aspect-[3/4] w-full items-center justify-center bg-well-dark text-caption text-paper"
          data-video-standby={post.id}
        >
          {post.posterUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- dynamic signed poster URL
            <img
              src={post.posterUrl}
              alt={post.caption}
              className="h-full w-full object-cover"
            />
          ) : (
            <span>Scroll to play video</span>
          )}
        </div>
      )}
      {active && (
        <div className="transport">
          <button
            type="button"
            aria-label={paused ? "Play video" : "Pause video"}
            onClick={() => setPaused((prev) => !prev)}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          </button>
          <time>{Math.floor(time / 60)}:{String(Math.floor(time % 60)).padStart(2, "0")}</time>
          <input type="range" aria-label="Scrub story" min={0} max={duration} step={0.1} value={time}
            disabled={!duration} onChange={(event) => {
              if (videoRef.current) videoRef.current.currentTime = event.currentTarget.valueAsNumber;
            }} />
          <button
            type="button"
            aria-label={muted ? "Unmute video" : "Mute video"}
            onClick={() => setMuted((prev) => !prev)}
          >
            {muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  );
}

function FeedPostCard({
  post,
  active,
  viewerProfileId,
  onLike,
  onSaveRecipe,
  onAdaptRecipe,
  onOpenComments,
  onShareDm,
  onToggleFollow,
  onBlock,
  onReport,
  onWithdraw,
  onTagClick,
  registerRef,
}: {
  post: SocialPostView;
  active: boolean;
  viewerProfileId: string | null;
  onLike: (post: SocialPostView) => void;
  onSaveRecipe: (post: SocialPostView) => void;
  onAdaptRecipe?: (post: SocialPostView) => void;
  onOpenComments: (post: SocialPostView) => void;
  onShareDm: (post: SocialPostView) => void;
  onToggleFollow: (post: SocialPostView) => void;
  onBlock: (post: SocialPostView) => void;
  onReport: (post: SocialPostView) => void;
  onWithdraw: (post: SocialPostView) => void;
  onTagClick?: (tag: string) => void;
  registerRef: (el: HTMLElement | null) => void;
}) {
  const [confirmSafety, setConfirmSafety] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const isSelf = viewerProfileId !== null && viewerProfileId === post.author.publicProfileId;
  const tribeLabel = post.tribe === "sweet" ? "Sugar" : "Salt";
  const hasIngredients = Boolean(post.recipePayload?.ingredients?.length);

  const source = [post.caption, post.recipePayload?.ingredients?.map((ingredient) =>
    ingredient.name + (ingredient.grams == null ? "" : " " + ingredient.grams + " g")).join(", "),
    post.mealCostCents === null ? null : formatCostCents(post.mealCostCents)].filter(Boolean).join("\n");
  return (
    <article ref={registerRef} data-post-id={post.id} id={"post-" + post.id} className="feed-post snap-start">
      <Kit screen="community">
        <div className="story">
          {post.kind === "video" && post.mediaUrl ? <FeedVideoPlayer post={post} active={active} /> : post.mediaUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed post media
            <img className="portrait" alt="" src={post.mediaUrl} />
          ) : post.kind === "routine" ? <Runner /> : <Art name="cat" className="fallback-art" />}
          <div className="byline">
            <div><Avatar seed={post.author.publicProfileId} /><div><b>@{post.author.handle}</b><small>{post.author.displayName}</small></div></div>
            {!isSelf && <button type="button" aria-pressed={Boolean(post.author.isFollowing)}
              onClick={() => onToggleFollow(post)}>{post.author.isFollowing ? "Following" : "Follow"}</button>}
          </div>
          <div className="caption">
            <b>{post.caption}</b>
            {post.author.badges.map((badge) => <span key={badge.metric}>{badge.displayValue}</span>)}
          </div>
        </div>
        <div className="postActions">
          <PostLike liked={post.viewerLiked} count={post.likeCount} toggle={() => onLike(post)} />
          <button type="button" aria-label={`Comment (${post.commentCount})`}
            onClick={() => onOpenComments(post)}><Icon name="coach" />{post.commentCount}</button>
          <button type="button" aria-label="Share via DM" onClick={() => onShareDm(post)}><Icon name="send" /></button>
          <AskDash title={post.recipePayload?.title ?? "Community post"} context={source}
            flow={post.kind === "routine" || post.kind === "video" ? "plan" : "swap"} />
          {hasIngredients && onAdaptRecipe && (
            <button type="button" onClick={() => onAdaptRecipe(post)}>
              <Icon name="repeat" size={18} />
              <span>Adapt for me</span>
            </button>
          )}
          <button type="button" disabled={!hasIngredients} aria-pressed={post.viewerSaved}
            aria-label={hasIngredients ? `Save recipe (${post.saveCount})` : "Save recipe unavailable: missing verified ingredients"}
            onClick={() => onSaveRecipe(post)}><Icon name="save" />{post.saveCount || null}</button>
        </div>
      </Kit>
      <div className="feed-meta flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Tag tone={post.tribe === "sweet" ? "yellow" : "olive"}>{tribeLabel}</Tag>
          {post.city && <Tag tone="neutral">{post.city}</Tag>}
          {!isSelf && <Button variant="ghost" size="sm" className="ml-auto"
            aria-label={`Report or block @${post.author.handle}`} onClick={() => setConfirmSafety((prev) => !prev)}>
            <Flag size={14} aria-hidden="true" />
          </Button>}
          {isSelf && (
            <Button
              variant="ghost"
              size="md"
              className="ml-auto"
              aria-expanded={confirmWithdraw}
              onClick={() => setConfirmWithdraw((prev) => !prev)}
            >
              Withdraw post
            </Button>
          )}
        </div>
        {(post.recipePayload || post.mealCostCents !== null) && (
          <div className="flex flex-col gap-1.5 rounded-[16px] bg-fog p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-caption font-semibold text-charcoal">
                {post.recipePayload?.title ?? "Meal details"}
              </span>
              {post.mealCostCents !== null && (
                <Tag tone="sage">{formatCostCents(post.mealCostCents)}</Tag>
              )}
            </div>
            {post.recipePayload && (
              <p className="m-0 text-tiny text-graphite">
                {typeof post.recipePayload.kcal === "number" && (
                  <>
                    <KcalText text={`${post.recipePayload.kcal} kcal`} />
                    {" · "}
                  </>
                )}
                {[
                  typeof post.recipePayload.proteinG === "number" ? `${post.recipePayload.proteinG}g P` : null,
                  typeof post.recipePayload.carbsG === "number" ? `${post.recipePayload.carbsG}g C` : null,
                  typeof post.recipePayload.fatG === "number" ? `${post.recipePayload.fatG}g F` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
            {post.recipePayload?.ingredients && post.recipePayload.ingredients.length > 0 ? (
              <p className="m-0 text-tiny text-muted">
                {post.recipePayload.ingredients
                  .map((ing) => (typeof ing.grams === "number" ? `${ing.name} (${ing.grams}g)` : ing.name))
                  .join(" · ")}
              </p>
            ) : (
              <p className="m-0 text-tiny text-muted">
                Verified ingredients required to save to Recipes.
              </p>
            )}
          </div>
        )}

        {!post.recipePayload && post.kind === "recipe" && (
          <p className="m-0 text-tiny text-muted">
            Verified ingredients required to save to Recipes.
          </p>
        )}

        {post.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {post.tags.map((tag) => (
              <Button
                key={tag}
                variant="ghost"
                size="sm"
                onClick={() => onTagClick?.(tag)}
              >
                #{tag}
              </Button>
            ))}
          </div>
        )}

        {confirmSafety && !isSelf && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-fog p-3">
            <span className="text-tiny text-graphite">Safety actions for @{post.author.handle}</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                leading={<Flag size={14} aria-hidden="true" />}
                onClick={() => {
                  setConfirmSafety(false);
                  onReport(post);
                }}
              >
                Report
              </Button>
              <Button
                variant="danger"
                size="sm"
                leading={<ShieldBan size={14} aria-hidden="true" />}
                onClick={() => {
                  setConfirmSafety(false);
                  onBlock(post);
                }}
              >
                Block
              </Button>
            </div>
          </div>
        )}

        {confirmWithdraw && isSelf && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-fog p-3">
            <span className="text-tiny text-graphite">
              Withdraw this post? Everyone stops seeing it.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="tertiary"
                size="md"
                onClick={() => setConfirmWithdraw(false)}
              >
                Cancel
              </Button>
              <Button
                variant="danger"
                size="md"
                data-armed="true"
                onClick={() => {
                  setConfirmWithdraw(false);
                  onWithdraw(post);
                }}
              >
                Withdraw now
              </Button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

/** Vertical scroll-snap feed mounting only the currently visible video. */
export default function CommunityFeed({
  posts, afterFirst,
  loading,
  viewerProfileId,
  onLike,
  onSaveRecipe,
  onAdaptRecipe,
  onOpenComments,
  onShareDm,
  onToggleFollow,
  onBlock,
  onReport,
  onWithdraw,
  onTagClick,
  onCreatePost,
}: {
  posts: SocialPostView[];
  afterFirst?: ReactNode;
  loading: boolean;
  viewerProfileId: string | null;
  onLike: (post: SocialPostView) => void;
  onSaveRecipe: (post: SocialPostView) => void;
  onAdaptRecipe?: (post: SocialPostView) => void;
  onOpenComments: (post: SocialPostView) => void;
  onShareDm: (post: SocialPostView) => void;
  onToggleFollow: (post: SocialPostView) => void;
  onBlock: (post: SocialPostView) => void;
  onReport: (post: SocialPostView) => void;
  onWithdraw: (post: SocialPostView) => void;
  onTagClick?: (tag: string) => void;
  onCreatePost: () => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(posts[0]?.id ?? null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const effectiveActiveId = posts.some((p) => p.id === activeId) ? activeId : (posts[0]?.id ?? null);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || posts.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestId: string | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.postId;
          if (id && entry.isIntersecting && entry.intersectionRatio >= bestRatio) {
            bestId = id;
            bestRatio = entry.intersectionRatio;
          }
        }
        if (bestId) setActiveId(bestId);
      },
      { threshold: [0.55, 0.75] },
    );
    for (const el of itemRefs.current.values()) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, [posts]);

  const empty = loading ? (
      <div className="flex flex-col gap-3" role="status">
        <div className="shell"><div className="surface h-64 rounded-[24px] bg-fog" /></div>
        <div className="shell"><div className="surface h-64 rounded-[24px] bg-fog" /></div>
      </div>
    ) : (
      <EmptyState
        title="No posts in this view yet"
        body="Share a meal, under-$8 find, recipe, or routine to kick off this circle."
        action={
          <Button variant="primary" size="md" onClick={onCreatePost}>
            Create first post
          </Button>
        }
      />
    );

  return (
    <div
      className="flex snap-y snap-mandatory flex-col overflow-y-auto"
      data-testid="community-feed"
      aria-label="JADOS Community feed"
    >
      {/* Keep filters mounted through every search response so typing retains focus. */}
      {afterFirst}
      {posts.length === 0 && empty}
      {posts.map((post) => (
        <FeedPostCard key={post.id}
          post={post}
          active={post.id === effectiveActiveId}
          viewerProfileId={viewerProfileId}
          onLike={onLike}
          onSaveRecipe={onSaveRecipe}
          onAdaptRecipe={onAdaptRecipe}
          onOpenComments={onOpenComments}
          onShareDm={onShareDm}
          onToggleFollow={onToggleFollow}
          onBlock={onBlock}
          onReport={onReport}
          onWithdraw={onWithdraw}
          onTagClick={onTagClick}
          registerRef={(el) => {
            if (el) itemRefs.current.set(post.id, el);
            else itemRefs.current.delete(post.id);
          }}
        />
      ))}
    </div>
  );
}
