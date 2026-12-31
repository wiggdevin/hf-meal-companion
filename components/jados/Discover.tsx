"use client";

import { useEffect, useState, type ReactNode } from "react";
import AskDash from "./AskDash";
import { Icon, Kit } from "./Kit";
import DiscoverChips from "@/components/social/DiscoverChips";
import PostArt from "@/components/social/PostArt";
import SearchField from "@/components/ui/SearchField";
import type { DiscoverQuery } from "@/lib/social/discover";
import type { SocialPostView } from "@/lib/social/types";

const TYPING_MS = 350;
const fmtPrice = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const breaksRules = (post: SocialPostView) => post.ruleCheck?.level === "breaks";
function postCardLabel(post: SocialPostView): string {
  const title = post.recipePayload?.title?.trim() || post.caption.trim().replace(/\s+/g, " ").slice(0, 80);
  const author = post.author.displayName?.trim(), subject = title || (author ? `${author}’s ${post.kind} post` : "Community post");
  return [subject, title && author ? `by ${author}` : null, post.mealCostCents == null ? null : fmtPrice(post.mealCostCents),
    breaksRules(post) && "breaks your food rules"]
    .filter(Boolean).join(", ");
}
/** The posts are the server's answer to `query`, page by page. `empty` takes their place when there are none, and `status` says for a
 *  screen reader what is there now. */
export default function Discover({ posts, query, onQuery, empty, status, onSelectPost }: {
  posts: SocialPostView[]; query: DiscoverQuery; onQuery: (next: DiscoverQuery) => void; empty?: ReactNode; status?: string;
  onSelectPost?: (post: SocialPostView) => void;
}) {
  const [typed, setTyped] = useState({ price: query.price, text: query.text });
  useEffect(() => {
    if (typed.price === query.price && typed.text === query.text) return;
    const wait = setTimeout(() => onQuery({ ...query, ...typed }), TYPING_MS);
    return () => clearTimeout(wait);
  }, [typed, query, onQuery]);
  const context = posts.slice(0, 3).map((p, i) =>
    `${i + 1}. ${p.recipePayload?.title ?? p.caption.slice(0, 160)}${p.mealCostCents == null ? "" : ` · ${fmtPrice(p.mealCostCents)}`}`)
    .join("\n");
  return <>
    <SearchField className="mx-3.5" label="Search posts" placeholder="Search meals, ingredients, tags" maxLength={60}
      value={typed.text} onValueChange={(text) => setTyped((t) => ({ ...t, text }))} />
    <p className="sr-only" role="status">{status}</p>
    <Kit screen="community" className="community-discover">
    <div className="row discover"><b>Discover</b>
      <label>Max $<input type="number" inputMode="decimal" min="0" step=".01" placeholder="Any"
        value={typed.price} onChange={(e) => setTyped((t) => ({ ...t, price: e.target.value }))} /></label>
      {posts.length > 0 && <AskDash flow="research" title="Compare meals" label="Ask Dash to compare posts" context={context} />}
    </div>
    <DiscoverChips activeFilter={query.filter} customMaxPrice={typed.price} onFilterChange={(filter, price = typed.price) => {
      setTyped((t) => ({ ...t, price }));
      onQuery({ ...typed, filter, price });
    }} />
    {!posts.length && empty}
    <div className="discover-masonry">{[0, 1].map((col) => <div key={col} className="discover-masonry-col">
      {posts.filter((_, i) => i % 2 === col).map((post, idx) => {
        const image = post.kind === "video" || post.mediaIsVideo ? post.posterUrl : post.mediaUrl;
        const tile = (col + idx) % 2 === 1 ? "discover-masonry-tile-tall" : "discover-masonry-tile-std";
        return <button key={post.id} id={`found-${post.id}`} type="button" className={`discover-masonry-tile ${tile}`} aria-label={postCardLabel(post)}
          onClick={() => onSelectPost ? onSelectPost(post)
            : document.getElementById(`post-${post.id}`)?.scrollIntoView({ block: "center" })}>
          {/* eslint-disable-next-line @next/next/no-img-element -- signed user media */}
          {image ? <img className="media-card-bg" alt="" src={image} /> : <PostArt post={post} compact />}
          {breaksRules(post) && <span className="discover-tile-pill top-2! bottom-auto!">Breaks your rules</span>}
          <span className="discover-tile-pill">
            {post.mealCostCents == null ? post.author.displayName : fmtPrice(post.mealCostCents)}<Icon name="arrow" size={14} /></span>
        </button>;
      })}</div>)}</div>
  </Kit></>;
}
