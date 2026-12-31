"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Eye, EyeOff, Flag, ShieldBan } from "lucide-react";
import AskDash from "@/components/jados/AskDash";
import { Avatar, Icon, Kit } from "@/components/jados/Kit";
import PostLike from "@/components/jados/PostLike";
import PostArt from "@/components/social/PostArt";
import PostRecipe from "@/components/social/PostRecipe";
import PostWorkout from "@/components/social/PostWorkout";
import Button from "@/components/ui/Button";
import KcalText from "@/components/ui/KcalText";
import Tag from "@/components/ui/Tag";
import { servingsOf } from "@/lib/social/recipe";
import type { SocialPostView } from "@/lib/social/types";
import { workoutLines } from "@/lib/social/workout";

const FeedVideoPlayer = dynamic(() => import("@/components/social/FeedVideoPlayer"), { ssr: false });
const RULE_TONE = { breaks: "bg-red-wash text-red-ink", open: "bg-fog text-graphite", fits: "bg-sage-wash text-sage-ink" };
const fmtPrice = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export type PostMediaCardProps = {
  post: SocialPostView; active: boolean; viewerProfileId: string | null;
  onLike: (p: SocialPostView) => void; onSaveRecipe: (p: SocialPostView) => void;
  onAdaptRecipe?: (p: SocialPostView) => void; onOpenComments?: (p: SocialPostView) => void;
  onShareDm?: (p: SocialPostView) => void; onToggleFollow: (p: SocialPostView) => void;
  onHide?: (p: SocialPostView, hide: boolean) => void; hidden?: boolean;
  onBlock: (p: SocialPostView) => void; onReport: (p: SocialPostView) => void;
  onWithdraw: (p: SocialPostView) => void; onEdit?: (p: SocialPostView) => void; onTagClick?: (tag: string) => void;
  onOpenAuthor?: (handle: string) => void;
  registerRef?: (el: HTMLElement | null) => void;
};

export default function PostMediaCard({
  post, active, viewerProfileId, onLike, onSaveRecipe, onAdaptRecipe, onOpenComments,
  onShareDm, onToggleFollow, onHide, hidden = false, onBlock, onReport, onWithdraw, onEdit, onTagClick, onOpenAuthor, registerRef,
}: PostMediaCardProps) {
  const [confirm, setConfirm] = useState<null | "safety" | "withdraw">(null);
  const [expanded, setExpanded] = useState(false);

  const isSelf = viewerProfileId !== null && viewerProfileId === post.author.publicProfileId;
  const tribeLabel = post.tribe === "sweet" ? "Sugar" : "Salt";
  const ings = post.recipePayload?.ingredients ?? [];
  const hasIngs = ings.length > 0;
  const recipeTitle = post.recipePayload?.title?.trim();
  // Without a recipe title the caption is the card's large title, and two lines hold about 40 characters at most.
  const isLong = post.caption.trim().length > (recipeTitle ? 110 : 40);
  const kcal = post.recipePayload?.kcal;
  const proteinG = post.recipePayload?.proteinG;
  const servings = servingsOf(post.recipePayload);
  const source = [
    post.caption,
    servings > 1 ? `Makes ${servings} servings, with these ingredients together:` : null,
    ings.map((i) => i.name + (i.grams == null ? "" : ` ${i.grams} g`)).join(", "),
    post.mealCostCents === null ? null : `${fmtPrice(post.mealCostCents)} / meal`,
    ...(post.workout ? workoutLines(post.workout) : []),
  ].filter(Boolean).join("\n");

  return (
    <article ref={registerRef} data-post-id={post.id} id={`post-${post.id}`} tabIndex={-1} className="feed-post post-editorial snap-start">
      <Kit screen="community">
        <div className="media-card post-media-card overflow-clip!">
          {(post.kind === "video" || post.mediaIsVideo) && post.mediaUrl ? <FeedVideoPlayer post={post} active={active} />
            : post.mediaUrl ? <img className="media-card-bg" alt="" src={post.mediaUrl} /> // eslint-disable-line @next/next/no-img-element
              : <PostArt post={post} />}
          <div className="media-card-layer post-top-row">
            <button type="button" className="glass-pill post-creator-pill" disabled={!onOpenAuthor}
              aria-label={`Open the profile of @${post.author.handle}`} onClick={() => onOpenAuthor?.(post.author.handle)}>
              <Avatar seed={post.author.publicProfileId} />
              <span className="post-creator-text">
                <b>@{post.author.handle}</b>
                <small>{[tribeLabel, post.city || post.author.displayName].filter(Boolean).join(" · ")}</small>
              </span>
            </button>
            {!isSelf && (
              <div className="post-top-controls">
                <button type="button" className="glass-pill post-follow-btn"
                  aria-pressed={Boolean(post.author.isFollowing)} onClick={() => onToggleFollow(post)}>
                  {post.author.isFollowing ? "Following" : "Follow"}
                </button>
                <button type="button" className="glass-pill post-more-btn" aria-label={`Hide, report or block @${post.author.handle}`}
                  aria-expanded={confirm === "safety"} onClick={() => setConfirm((c) => (c === "safety" ? null : "safety"))}>
                  <Icon name="dots" size={18} />
                </button>
              </div>
            )}
          </div>
          <div className="media-card-layer post-card-lower">
            {/* An open caption can reach the bright top of the picture, so it gets a dark ground. */}
            <div className={expanded ? "post-bottom-scrim rounded-2xl bg-well-dark/80 p-3" : "post-bottom-scrim"}>
              {recipeTitle ? (
                <>
                  <h3 className="post-editorial-title">{recipeTitle}</h3>
                  <p className={!expanded && isLong ? "post-editorial-caption post-editorial-caption-clamped" : "post-editorial-caption"}>
                    {post.caption}
                  </p>
                </>
              ) : expanded ? <p className="post-editorial-caption">{post.caption}</p>
                : <h3 className={isLong ? "post-editorial-title" : "post-editorial-title line-clamp-none!"}>{post.caption}</h3>}
              {isLong && (
                <button type="button" className="post-more-caption-btn" aria-expanded={expanded} onClick={() => setExpanded((p) => !p)}>
                  {expanded ? "less" : "more"}
                </button>
              )}
              <div className="post-chips">
                {post.ruleCheck?.level === "breaks" && <span className="post-chip">Breaks your food rules</span>}
                {post.mealCostCents !== null && <span className="post-chip post-chip-hot">{fmtPrice(post.mealCostCents)}</span>}
                {(typeof kcal === "number" || typeof proteinG === "number") && (
                  <span className="post-chip">
                    {typeof kcal === "number" && <KcalText text={`${kcal} kcal`} />}
                    {typeof kcal === "number" && typeof proteinG === "number" && " · "}
                    {typeof proteinG === "number" && `${proteinG} g protein`}
                    {servings > 1 && " a serving"}
                  </span>
                )}
                {post.author.badges.map((b) => <span key={b.metric} className="post-chip">{b.displayValue}</span>)}
              </div>
            </div>
            <div className="rail-actions post-action-rail">
              <PostLike liked={post.viewerLiked} count={post.likeCount} toggle={() => onLike(post)} />
              {onOpenComments && (
                <button type="button" aria-label={`Comment (${post.commentCount})`} onClick={() => onOpenComments(post)}>
                  <Icon name="coach" size={20} /><span>{post.commentCount}</span>
                </button>
              )}
              <AskDash title={post.recipePayload?.title ?? "Community post"} context={source}
                flow={post.kind === "routine" || post.kind === "video" ? "plan" : "swap"} />
              {hasIngs && onAdaptRecipe && (
                <button type="button" aria-label="Adapt for me" onClick={() => onAdaptRecipe(post)}>
                  <Icon name="repeat" size={18} /><span>Adapt</span>
                </button>
              )}
              <button type="button" disabled={!hasIngs} aria-pressed={post.viewerSaved} onClick={() => onSaveRecipe(post)}
                aria-label={hasIngs ? `Save recipe (${post.saveCount})` : "Save recipe unavailable: missing verified ingredients"}>
                <Icon name="save" size={18} />{post.saveCount > 0 && <span>{post.saveCount}</span>}
              </button>
              {onShareDm && (
                <button type="button" aria-label="Share via DM" onClick={() => onShareDm(post)}><Icon name="send" size={18} /></button>
              )}
            </div>
          </div>
        </div>
      </Kit>
      <div className="feed-meta flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Tag tone={post.tribe === "sweet" ? "yellow" : "olive"}>{tribeLabel}</Tag>
          {post.city && <Tag tone="neutral">{post.city}</Tag>}
          {post.edited && <Tag tone="neutral">Edited</Tag>}
          {post.tags.map((t) => <Button key={t} variant="ghost" size="sm" onClick={() => onTagClick?.(t)}>#{t}</Button>)}
          {isSelf && (
            <div className="ml-auto flex flex-wrap justify-end">
              {onEdit && <Button variant="ghost" size="md" onClick={() => onEdit(post)}>Edit post</Button>}
              <Button variant="ghost" size="md" aria-expanded={confirm === "withdraw"}
                onClick={() => setConfirm((c) => (c === "withdraw" ? null : "withdraw"))}>Withdraw post</Button>
            </div>
          )}
        </div>
        {post.ruleCheck && <p className={`m-0 rounded-[16px] p-3 text-tiny ${RULE_TONE[post.ruleCheck.level]}`}>{post.ruleCheck.text}</p>}
        <PostRecipe post={post} />
        {post.workout && <PostWorkout postId={post.id} workout={post.workout} own={isSelf} />}
        {((confirm === "safety" && !isSelf) || (confirm === "withdraw" && isSelf)) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-fog p-3">
            <span className="text-tiny text-graphite">
              {confirm === "safety" ? `Safety actions for @${post.author.handle}` : "Withdraw this post? Everyone stops seeing it."}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {confirm === "safety" ? (
                <>
                  {onHide && (
                    <Button variant="secondary" size="sm" onClick={() => { setConfirm(null); onHide(post, !hidden); }}
                      leading={hidden ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}>
                      {hidden ? "Show again" : "Hide post"}
                    </Button>
                  )}
                  <Button variant="secondary" size="sm" leading={<Flag size={14} aria-hidden="true" />}
                    onClick={() => onReport(post)}>Report</Button>
                  <Button variant="danger" size="sm" leading={<ShieldBan size={14} aria-hidden="true" />}
                    onClick={() => { setConfirm(null); onBlock(post); }}>Block</Button>
                </>
              ) : (
                <>
                  <Button variant="tertiary" size="md" onClick={() => setConfirm(null)}>Cancel</Button>
                  <Button variant="danger" size="md" data-armed="true" onClick={() => { setConfirm(null); onWithdraw(post); }}>
                    Withdraw now
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
