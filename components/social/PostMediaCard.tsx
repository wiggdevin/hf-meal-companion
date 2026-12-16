"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Flag, ShieldBan } from "lucide-react";
import AskDash from "@/components/jados/AskDash";
import { Avatar, Icon, Kit } from "@/components/jados/Kit";
import PostLike from "@/components/jados/PostLike";
import PostArt from "@/components/social/PostArt";
import Button from "@/components/ui/Button";
import KcalText from "@/components/ui/KcalText";
import Tag from "@/components/ui/Tag";
import type { SocialPostView } from "@/lib/social/types";

const FeedVideoPlayer = dynamic(() => import("@/components/social/FeedVideoPlayer"), {
  ssr: false,
});

function formatMealPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function formatDurationChip(seconds: number): string {
  const mins = Math.max(1, Math.round(seconds / 60));
  return `${mins} min`;
}

export type PostMediaCardProps = {
  post: SocialPostView;
  active: boolean;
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
  registerRef?: (el: HTMLElement | null) => void;
};

export default function PostMediaCard({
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
}: PostMediaCardProps) {
  const [confirmSafety, setConfirmSafety] = useState(false);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [captionExpanded, setCaptionExpanded] = useState(false);

  const isSelf = viewerProfileId !== null && viewerProfileId === post.author.publicProfileId;
  const tribeLabel = post.tribe === "sweet" ? "Sugar" : "Salt";
  const hasIngredients = Boolean(post.recipePayload?.ingredients?.length);
  const hasRecipeTitle = Boolean(post.recipePayload?.title?.trim());
  const isLongCaption = post.caption.trim().length > 110;

  const source = [
    post.caption,
    post.recipePayload?.ingredients
      ?.map((ingredient) =>
        ingredient.name + (ingredient.grams == null ? "" : ` ${ingredient.grams} g`),
      )
      .join(", "),
    post.mealCostCents === null ? null : `${formatMealPrice(post.mealCostCents)} / meal`,
  ]
    .filter(Boolean)
    .join("\n");

  const creatorSubline = [tribeLabel, post.city || post.author.displayName]
    .filter(Boolean)
    .join(" · ");

  const hasRecipeMacros =
    post.recipePayload != null &&
    (typeof post.recipePayload.kcal === "number" ||
      typeof post.recipePayload.proteinG === "number");

  return (
    <article
      ref={registerRef}
      data-post-id={post.id}
      id={`post-${post.id}`}
      className="feed-post post-editorial snap-start"
    >
      <Kit screen="community">
        <div className="media-card post-media-card">
          {post.kind === "video" && post.mediaUrl ? (
            <FeedVideoPlayer post={post} active={active} />
          ) : post.mediaUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed post media
            <img className="media-card-bg" alt="" src={post.mediaUrl} />
          ) : (
            <PostArt post={post} />
          )}

          <div className="media-card-layer post-top-row">
            <div className="glass-pill post-creator-pill">
              <Avatar seed={post.author.publicProfileId} />
              <div className="post-creator-text">
                <b>@{post.author.handle}</b>
                <small>{creatorSubline}</small>
              </div>
            </div>

            <div className="post-top-controls">
              {!isSelf && (
                <button
                  type="button"
                  className="glass-pill post-follow-btn"
                  aria-pressed={Boolean(post.author.isFollowing)}
                  onClick={() => onToggleFollow(post)}
                >
                  {post.author.isFollowing ? "Following" : "Follow"}
                </button>
              )}
              {!isSelf && (
                <button
                  type="button"
                  className="glass-pill post-more-btn"
                  aria-label={`Report or block @${post.author.handle}`}
                  aria-expanded={confirmSafety}
                  onClick={() => setConfirmSafety((prev) => !prev)}
                >
                  <Icon name="dots" size={18} />
                </button>
              )}
            </div>
          </div>

          <div className="media-card-layer post-card-lower">
            <div className="post-bottom-scrim">
              {hasRecipeTitle ? (
                <>
                  <h3 className="post-editorial-title">{post.recipePayload?.title}</h3>
                  <p
                    className={
                      !captionExpanded && isLongCaption
                        ? "post-editorial-caption post-editorial-caption-clamped"
                        : "post-editorial-caption"
                    }
                  >
                    {post.caption}
                  </p>
                </>
              ) : (
                <h3
                  className={
                    !captionExpanded && isLongCaption
                      ? "post-editorial-title"
                      : "post-editorial-title"
                  }
                >
                  {post.caption}
                </h3>
              )}

              {isLongCaption && (
                <button
                  type="button"
                  className="post-more-caption-btn"
                  aria-expanded={captionExpanded}
                  onClick={() => setCaptionExpanded((prev) => !prev)}
                >
                  {captionExpanded ? "less" : "more"}
                </button>
              )}

              <div className="post-chips">
                {post.mealCostCents !== null && (
                  <span className="post-chip post-chip-hot">
                    {formatMealPrice(post.mealCostCents)}
                  </span>
                )}
                {hasRecipeMacros && (
                  <span className="post-chip">
                    {typeof post.recipePayload?.kcal === "number" && (
                      <KcalText text={`${post.recipePayload.kcal} kcal`} />
                    )}
                    {typeof post.recipePayload?.kcal === "number" &&
                      typeof post.recipePayload?.proteinG === "number" &&
                      " · "}
                    {typeof post.recipePayload?.proteinG === "number" &&
                      `${post.recipePayload.proteinG} g protein`}
                  </span>
                )}
                {post.kind === "routine" && (
                  <span className="post-chip">
                    {post.durationSec ? formatDurationChip(post.durationSec) : "4 × 45 min"}
                  </span>
                )}
                {post.author.badges.map((badge) => (
                  <span key={badge.metric} className="post-chip">
                    {badge.displayValue}
                  </span>
                ))}
              </div>
            </div>

            <div className="rail-actions post-action-rail">
              <PostLike
                liked={post.viewerLiked}
                count={post.likeCount}
                toggle={() => onLike(post)}
              />
              {onOpenComments && (
                <button
                  type="button"
                  aria-label={`Comment (${post.commentCount})`}
                  onClick={() => onOpenComments(post)}
                >
                  <Icon name="coach" size={20} />
                  <span>{post.commentCount}</span>
                </button>
              )}
              <AskDash
                title={post.recipePayload?.title ?? "Community post"}
                context={source}
                flow={post.kind === "routine" || post.kind === "video" ? "plan" : "swap"}
              />
              {hasIngredients && onAdaptRecipe && (
                <button
                  type="button"
                  aria-label="Adapt for me"
                  onClick={() => onAdaptRecipe(post)}
                >
                  <Icon name="repeat" size={18} />
                  <span>Adapt</span>
                </button>
              )}
              <button
                type="button"
                disabled={!hasIngredients}
                aria-pressed={post.viewerSaved}
                aria-label={
                  hasIngredients
                    ? `Save recipe (${post.saveCount})`
                    : "Save recipe unavailable: missing verified ingredients"
                }
                onClick={() => onSaveRecipe(post)}
              >
                <Icon name="save" size={18} />
                {post.saveCount > 0 && <span>{post.saveCount}</span>}
              </button>
              {onShareDm && (
                <button
                  type="button"
                  aria-label="Share via DM"
                  onClick={() => onShareDm(post)}
                >
                  <Icon name="send" size={18} />
                </button>
              )}
            </div>
          </div>
        </div>
      </Kit>

      <div className="feed-meta flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Tag tone={post.tribe === "sweet" ? "yellow" : "olive"}>{tribeLabel}</Tag>
          {post.city && <Tag tone="neutral">{post.city}</Tag>}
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

        {hasIngredients && post.recipePayload?.ingredients && (
          <p className="m-0 text-tiny text-muted">
            {post.recipePayload.ingredients
              .map((ing) => (typeof ing.grams === "number" ? `${ing.name} (${ing.grams}g)` : ing.name))
              .join(" · ")}
          </p>
        )}

        {!hasIngredients && (post.recipePayload || post.kind === "recipe") && (
          <p className="m-0 text-tiny text-muted">
            Verified ingredients required to save to Recipes.
          </p>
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
