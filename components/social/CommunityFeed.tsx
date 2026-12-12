"use client";

import { useEffect, useRef, useState } from "react";
import { Bookmark, Flag, Heart, MessageCircle, Pause, Play, Send, ShieldBan, Volume2, VolumeX } from "lucide-react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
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
    <div className="relative overflow-hidden rounded-[16px] bg-well-dark">
      {active ? (
        <video
          ref={videoRef}
          src={post.mediaUrl}
          poster={post.posterUrl ?? undefined}
          autoPlay
          muted={muted}
          loop
          playsInline
          aria-label={`Video post by @${post.author.handle}`}
          className="aspect-[3/4] w-full object-cover"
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
        <div className="absolute bottom-3 right-3 flex items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            aria-label={paused ? "Play video" : "Pause video"}
            onClick={() => setPaused((prev) => !prev)}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-label={muted ? "Unmute video" : "Mute video"}
            onClick={() => setMuted((prev) => !prev)}
          >
            {muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
          </Button>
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
  onOpenComments,
  onShareDm,
  onToggleFollow,
  onBlock,
  onReport,
  onTagClick,
  registerRef,
}: {
  post: SocialPostView;
  active: boolean;
  viewerProfileId: string | null;
  onLike: (post: SocialPostView) => void;
  onSaveRecipe: (post: SocialPostView) => void;
  onOpenComments: (post: SocialPostView) => void;
  onShareDm: (post: SocialPostView) => void;
  onToggleFollow: (post: SocialPostView) => void;
  onBlock: (post: SocialPostView) => void;
  onReport: (post: SocialPostView) => void;
  onTagClick?: (tag: string) => void;
  registerRef: (el: HTMLElement | null) => void;
}) {
  const [confirmSafety, setConfirmSafety] = useState(false);
  const isSelf = viewerProfileId !== null && viewerProfileId === post.author.publicProfileId;
  const tribeLabel = post.tribe === "sweet" ? "Sugar" : "Salt";
  const hasIngredients = Boolean(post.recipePayload?.ingredients?.length);

  return (
    <div ref={registerRef} data-post-id={post.id} className="snap-start pb-4">
      <CardFrame as="article" size="md" className="gap-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-caption font-semibold text-charcoal">
                {post.author.displayName}
              </span>
              <span className="truncate text-tiny text-muted">@{post.author.handle}</span>
              <Tag tone={post.tribe === "sweet" ? "yellow" : "olive"}>{tribeLabel}</Tag>
              {post.city && <Tag tone="neutral">{post.city}</Tag>}
            </div>
            {post.author.badges.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="Verified badges">
                {post.author.badges.map((badge) => (
                  <Tag key={badge.metric} tone="sage" size="md">
                    {badge.displayValue}
                  </Tag>
                ))}
              </div>
            )}
          </div>
          {!isSelf && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onToggleFollow(post)}
              aria-pressed={Boolean(post.author.isFollowing)}
            >
              {post.author.isFollowing ? "Following" : "Follow"}
            </Button>
          )}
        </div>

        {post.kind === "video" && post.mediaUrl && (
          <FeedVideoPlayer post={post} active={active} />
        )}

        {post.kind !== "video" && post.mediaUrl && (
          <div className="overflow-hidden rounded-[16px] bg-fog">
            {/* eslint-disable-next-line @next/next/no-img-element -- dynamic signed media URL */}
            <img
              src={post.mediaUrl}
              alt={post.caption}
              className="aspect-[4/3] w-full object-cover"
            />
          </div>
        )}

        <p className="m-0 text-body-md text-charcoal">{post.caption}</p>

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

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant={post.viewerLiked ? "primary" : "tertiary"}
              size="sm"
              aria-pressed={post.viewerLiked}
              aria-label={`Like post (${post.likeCount})`}
              leading={<Heart size={15} aria-hidden="true" />}
              onClick={() => onLike(post)}
            >
              {post.likeCount}
            </Button>
            <Button
              variant={post.viewerSaved ? "secondary" : "tertiary"}
              size="sm"
              disabled={!hasIngredients}
              title={
                hasIngredients
                  ? undefined
                  : "Verified recipe ingredients required to save"
              }
              aria-pressed={post.viewerSaved}
              aria-label={
                hasIngredients
                  ? `Save recipe (${post.saveCount})`
                  : `Save recipe unavailable: missing verified ingredients`
              }
              leading={<Bookmark size={15} aria-hidden="true" />}
              onClick={() => onSaveRecipe(post)}
            >
              Save {post.saveCount > 0 ? `(${post.saveCount})` : ""}
            </Button>
            <Button
              variant="tertiary"
              size="sm"
              aria-label={`Comment (${post.commentCount})`}
              leading={<MessageCircle size={15} aria-hidden="true" />}
              onClick={() => onOpenComments(post)}
            >
              {post.commentCount}
            </Button>
            <Button
              variant="tertiary"
              size="sm"
              aria-label="Share via DM"
              leading={<Send size={15} aria-hidden="true" />}
              onClick={() => onShareDm(post)}
            >
              DM
            </Button>
          </div>
          {!isSelf && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Report or block @${post.author.handle}`}
              onClick={() => setConfirmSafety((prev) => !prev)}
            >
              <Flag size={14} aria-hidden="true" />
            </Button>
          )}
        </div>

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
      </CardFrame>
    </div>
  );
}

/** Vertical scroll-snap feed mounting only the currently visible video. */
export default function CommunityFeed({
  posts,
  loading,
  viewerProfileId,
  onLike,
  onSaveRecipe,
  onOpenComments,
  onShareDm,
  onToggleFollow,
  onBlock,
  onReport,
  onTagClick,
  onCreatePost,
}: {
  posts: SocialPostView[];
  loading: boolean;
  viewerProfileId: string | null;
  onLike: (post: SocialPostView) => void;
  onSaveRecipe: (post: SocialPostView) => void;
  onOpenComments: (post: SocialPostView) => void;
  onShareDm: (post: SocialPostView) => void;
  onToggleFollow: (post: SocialPostView) => void;
  onBlock: (post: SocialPostView) => void;
  onReport: (post: SocialPostView) => void;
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

  if (loading && posts.length === 0) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <div className="shell"><div className="surface h-64 rounded-[24px] bg-fog" /></div>
        <div className="shell"><div className="surface h-64 rounded-[24px] bg-fog" /></div>
      </div>
    );
  }

  if (posts.length === 0) {
    return (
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
  }

  return (
    <div
      className="flex snap-y snap-mandatory flex-col overflow-y-auto"
      data-testid="community-feed"
      aria-label="JADAS Community feed"
    >
      {posts.map((post) => (
        <FeedPostCard
          key={post.id}
          post={post}
          active={post.id === effectiveActiveId}
          viewerProfileId={viewerProfileId}
          onLike={onLike}
          onSaveRecipe={onSaveRecipe}
          onOpenComments={onOpenComments}
          onShareDm={onShareDm}
          onToggleFollow={onToggleFollow}
          onBlock={onBlock}
          onReport={onReport}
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
