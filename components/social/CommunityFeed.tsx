"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import PostMediaCard from "@/components/social/PostMediaCard";
import Button from "@/components/ui/Button";
import EmptyState from "@/components/ui/EmptyState";
import type { SocialPostView } from "@/lib/social/types";

/** Vertical scroll-snap feed mounting only the currently visible video. */
export default function CommunityFeed({
  posts,
  afterFirst,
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
  onOpenComments?: (post: SocialPostView) => void;
  onShareDm?: (post: SocialPostView) => void;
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
    <div className="flex flex-col gap-3 px-4" role="status" aria-label="Loading posts">
      <div className="community-skeleton-hero" />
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
        <PostMediaCard
          key={post.id}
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
