"use client";

import { useState } from "react";
import AskDash from "./AskDash";
import { Icon, Kit } from "./Kit";
import DiscoverChips, { filterDiscoverPosts, type DiscoverFilter } from "@/components/social/DiscoverChips";
import PostArt from "@/components/social/PostArt";
import type { SocialPostView } from "@/lib/social/types";

const fmtPrice = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const breaksRules = (post: SocialPostView) => post.ruleCheck?.level === "breaks";
function postCardLabel(post: SocialPostView): string {
  const title = post.recipePayload?.title?.trim() || post.caption.trim().replace(/\s+/g, " ").slice(0, 80);
  const author = post.author.displayName?.trim(), subject = title || (author ? `${author}’s ${post.kind} post` : "Community post");
  return [subject, title && author ? `by ${author}` : null, post.mealCostCents == null ? null : fmtPrice(post.mealCostCents),
    breaksRules(post) && "breaks your food rules"]
    .filter(Boolean).join(", ");
}
export default function Discover({ posts, onSelectPost }: {
  posts: SocialPostView[]; onSelectPost?: (post: SocialPostView) => void;
}) {
  const [budget, setBudget] = useState(""), [activeFilter, setActiveFilter] = useState<DiscoverFilter>("all");
  const shown = filterDiscoverPosts(posts, activeFilter, budget);
  const context = shown.slice(0, 3).map((p, i) =>
    `${i + 1}. ${p.recipePayload?.title ?? p.caption.slice(0, 160)}${p.mealCostCents == null ? "" : ` · ${fmtPrice(p.mealCostCents)}`}`)
    .join("\n");
  return <Kit screen="community" className="community-discover">
    <div className="row discover"><b>Discover</b>
      <label>Max $<input type="number" inputMode="decimal" min="0" step=".01" placeholder="Any"
        value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
      {shown.length > 0 && <AskDash flow="research" title="Compare meals" label="Ask Dash to compare posts" context={context} />}
    </div>
    <DiscoverChips activeFilter={activeFilter} onFilterChange={setActiveFilter}
      customMaxPrice={budget} onCustomMaxPriceChange={setBudget} />
    {!shown.length && <p className="postNotice">No posts in this feed match that filter.</p>}
    <div className="discover-masonry">{[0, 1].map((col) => <div key={col} className="discover-masonry-col">
      {shown.filter((_, i) => i % 2 === col).map((post, idx) => {
        const image = post.kind === "video" || post.mediaIsVideo ? post.posterUrl : post.mediaUrl;
        const tile = (col + idx) % 2 === 1 ? "discover-masonry-tile-tall" : "discover-masonry-tile-std";
        return <button key={post.id} type="button" className={`discover-masonry-tile ${tile}`} aria-label={postCardLabel(post)}
          onClick={() => onSelectPost ? onSelectPost(post)
            : document.getElementById(`post-${post.id}`)?.scrollIntoView({ block: "center" })}>
          {/* eslint-disable-next-line @next/next/no-img-element -- signed user media */}
          {image ? <img className="media-card-bg" alt="" src={image} /> : <PostArt post={post} compact />}
          {breaksRules(post) && <span className="discover-tile-pill top-2! bottom-auto!">Breaks your rules</span>}
          <span className="discover-tile-pill">
            {post.mealCostCents == null ? post.author.displayName : fmtPrice(post.mealCostCents)}<Icon name="arrow" size={14} /></span>
        </button>;
      })}</div>)}</div>
  </Kit>;
}
