"use client";

import { Art, Runner } from "@/components/jados/Kit";
import { resolvePostArt } from "@/lib/social/post-art";
import type { SocialPostView } from "@/lib/social/types";

/**
 * Deterministic local visual backdrop for posts without uploaded media.
 * Decorative (`aria-hidden="true"`): when `showHeadline` is false, the foreground
 * card renders the single accessible caption so screen readers and tests never see duplicates.
 */
export default function PostArt({
  post,
  compact = false,
  showHeadline = compact,
}: {
  post: Pick<SocialPostView, "id" | "kind" | "caption" | "recipePayload" | "tribe">;
  compact?: boolean;
  showHeadline?: boolean;
}) {
  const art = resolvePostArt(post);

  if (art.kind === "runner") {
    return (
      <div className="media-card-bg" aria-hidden="true" data-post-art="runner">
        <Runner />
      </div>
    );
  }

  if (art.kind === "image") {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- local static meal/vector art
      <img
        src={art.src}
        alt=""
        aria-hidden="true"
        data-post-art={art.fit === "contain" ? "dish" : "meal"}
        className={art.fit === "contain" ? "media-card-bg post-art-img post-art-dish" : "media-card-bg post-art-img"}
      />
    );
  }

  if (art.kind === "poster") {
    return (
      <div
        className={compact ? "media-card-bg post-art-poster post-art-poster-compact" : "media-card-bg post-art-poster"}
        data-variant={art.variant}
        data-post-art="poster"
        aria-hidden="true"
      >
        <span className="post-art-poster-eyebrow">{art.eyebrow}</span>
        {showHeadline && <p className="post-art-poster-headline">{art.headline}</p>}
      </div>
    );
  }

  return (
    <div className="media-card-bg post-art-cat" aria-hidden="true" data-post-art="cat">
      <Art name="cat" className="post-art-cat-svg" />
    </div>
  );
}
