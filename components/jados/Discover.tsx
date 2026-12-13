"use client";

import { useState } from "react";
import { Icon, Kit, Runner, Art } from "./Kit";
import AskDash from "./AskDash";
import type { SocialPostView } from "@/lib/social/types";

function postCardLabel(post: SocialPostView): string {
  const title = post.recipePayload?.title?.trim()
    || post.caption.trim().replace(/\s+/g, " ").slice(0, 80);
  const price = post.mealCostCents == null ? null : `$${(post.mealCostCents / 100).toFixed(2)}`;
  const author = post.author.displayName?.trim();
  const subject = title || (author ? `${author}’s ${post.kind} post` : "Community post");
  const parts = [subject];
  if (title && author) parts.push(`by ${author}`);
  if (price) parts.push(price);
  return parts.join(", ");
}

export default function Discover({ posts }: { posts: SocialPostView[] }) {
  const [budget, setBudget] = useState("");
  const shown = budget === "" ? posts : posts.filter((p) => p.mealCostCents != null && p.mealCostCents <= Number(budget) * 100)
    .sort((a, b) => (a.mealCostCents ?? 0) - (b.mealCostCents ?? 0));
  return <Kit screen="community" className="community-discover">
    <div className="row discover"><b>Discover</b>
      <label>Max $ <input type="number" inputMode="decimal" min="0" step=".01" placeholder="Any" value={budget}
        onChange={(e) => setBudget(e.target.value)} /></label>
      {shown.length > 0 && <AskDash flow="research" title="Compare meals" label="Ask Dash to compare posts"
        context={shown.slice(0, 3).map((post, i) => `${i + 1}. ${post.recipePayload?.title ?? post.caption.slice(0, 160)}${post.mealCostCents == null ? "" : " · $" + (post.mealCostCents / 100).toFixed(2)}`).join("\n")} />}
    </div>
    {!shown.length && <p className="postNotice">No priced posts in this feed match that limit.</p>}
    <div className="masonry">{[0, 1].map((col) => <div key={col}>
      {shown.filter((_, i) => i % 2 === col).map((post) => {
        const image = post.kind === "video" ? post.posterUrl : post.mediaUrl;
        return <button key={post.id} type="button" aria-label={postCardLabel(post)} onClick={() => document.getElementById("post-" + post.id)?.scrollIntoView({ block: "center" })}>
          {image ?
            // eslint-disable-next-line @next/next/no-img-element -- signed user media
            <img className="portrait" alt="" src={image} /> :
            post.kind === "routine" ? <Runner /> : <Art name="cat" className="cat" />}
          <span>{post.mealCostCents == null ? post.author.displayName : "$" + (post.mealCostCents / 100).toFixed(2)} <Icon name="arrow" size={14} /></span>
        </button>;
      })}
    </div>)}</div>
  </Kit>;
}
