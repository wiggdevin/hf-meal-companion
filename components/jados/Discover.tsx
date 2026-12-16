"use client";

import { useState } from "react";
import AskDash from "./AskDash";
import { Icon, Kit } from "./Kit";
import DiscoverChips, {
  filterDiscoverPosts,
  type DiscoverFilter,
} from "@/components/social/DiscoverChips";
import PostArt from "@/components/social/PostArt";
import type { SocialPostView } from "@/lib/social/types";

function postCardLabel(post: SocialPostView): string {
  const title =
    post.recipePayload?.title?.trim() ||
    post.caption.trim().replace(/\s+/g, " ").slice(0, 80);
  const price =
    post.mealCostCents == null ? null : `$${(post.mealCostCents / 100).toFixed(2)}`;
  const author = post.author.displayName?.trim();
  const subject = title || (author ? `${author}’s ${post.kind} post` : "Community post");
  const parts = [subject];
  if (title && author) parts.push(`by ${author}`);
  if (price) parts.push(price);
  return parts.join(", ");
}

export default function Discover({
  posts,
  onSelectPost,
}: {
  posts: SocialPostView[];
  onSelectPost?: (post: SocialPostView) => void;
}) {
  const [budget, setBudget] = useState("");
  const [activeFilter, setActiveFilter] = useState<DiscoverFilter>("all");
  const shown = filterDiscoverPosts(posts, activeFilter, budget);

  return (
    <Kit screen="community" className="community-discover">
      <div className="row discover">
        <b>Discover</b>
        <label>
          Max $
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step=".01"
            placeholder="Any"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
          />
        </label>
        {shown.length > 0 && (
          <AskDash
            flow="research"
            title="Compare meals"
            label="Ask Dash to compare posts"
            context={shown
              .slice(0, 3)
              .map(
                (post, i) =>
                  `${i + 1}. ${post.recipePayload?.title ?? post.caption.slice(0, 160)}${
                    post.mealCostCents == null
                      ? ""
                      : " · $" + (post.mealCostCents / 100).toFixed(2)
                  }`,
              )
              .join("\n")}
          />
        )}
      </div>

      <DiscoverChips
        activeFilter={activeFilter}
        onFilterChange={setActiveFilter}
        customMaxPrice={budget}
        onCustomMaxPriceChange={setBudget}
      />

      {!shown.length && (
        <p className="postNotice">No posts in this feed match that filter.</p>
      )}

      <div className="discover-masonry">
        {[0, 1].map((col) => (
          <div key={col} className="discover-masonry-col">
            {shown
              .filter((_, i) => i % 2 === col)
              .map((post, idx) => {
                const image = post.kind === "video" ? post.posterUrl : post.mediaUrl;
                const isTall = (col + idx) % 2 === 1;
                return (
                  <button
                    key={post.id}
                    type="button"
                    className={
                      isTall
                        ? "discover-masonry-tile discover-masonry-tile-tall"
                        : "discover-masonry-tile discover-masonry-tile-std"
                    }
                    aria-label={postCardLabel(post)}
                    onClick={() => {
                      if (onSelectPost) {
                        onSelectPost(post);
                      } else {
                        document
                          .getElementById(`post-${post.id}`)
                          ?.scrollIntoView({ block: "center" });
                      }
                    }}
                  >
                    {image ? (
                      // eslint-disable-next-line @next/next/no-img-element -- signed user media
                      <img className="media-card-bg" alt="" src={image} />
                    ) : (
                      <PostArt post={post} compact />
                    )}
                    <span className="discover-tile-pill">
                      {post.mealCostCents == null
                        ? post.author.displayName
                        : `$${(post.mealCostCents / 100).toFixed(2)}`}
                      <Icon name="arrow" size={14} />
                    </span>
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </Kit>
  );
}
