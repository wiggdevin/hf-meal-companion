import { illustrativeMealImage } from "@/lib/today/meal-art";
import type { ClubFocus, SocialPostView } from "@/lib/social/types";

export type PostArtDescriptor =
  | { kind: "image"; src: string; fit: "cover" | "contain" }
  | { kind: "runner" }
  | { kind: "poster"; headline: string; variant: "hot" | "panel"; eyebrow: string }
  | { kind: "cat" };

export type ClubArtDescriptor =
  | { kind: "image"; src: string }
  | { kind: "runner" };

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function extractPosterHeadline(caption: string): string {
  const first = caption.trim().split(/\n+/)[0]?.trim() ?? "";
  if (!first) return "JADOS Community";
  return first.length > 76 ? `${first.slice(0, 73).trimEnd()}…` : first;
}

/**
 * Picks a deterministic local visual backdrop for any community post without uploaded media.
 * Zero external URLs: every returned asset lives under `public/meal-art/` or `public/jados/`.
 */
export function resolvePostArt(
  post: Pick<
    SocialPostView,
    "id" | "kind" | "caption" | "recipePayload" | "tribe"
  >,
): PostArtDescriptor {
  if (post.kind === "routine") {
    return { kind: "runner" };
  }

  if (post.kind === "recipe") {
    const title = post.recipePayload?.title ?? post.caption;
    const ingredients = post.recipePayload?.ingredients ?? [];
    const matched =
      illustrativeMealImage(title, ingredients) ??
      illustrativeMealImage(post.caption, []);
    if (matched) {
      return { kind: "image", src: matched, fit: "cover" };
    }
    return { kind: "image", src: "/jados/dish.svg", fit: "contain" };
  }

  if (post.kind === "tip") {
    const variant = hashString(post.id) % 2 === 0 ? "hot" : "panel";
    const eyebrow = post.tribe === "sweet" ? "SUGAR · TIP" : "SALT · TIP";
    return {
      kind: "poster",
      headline: extractPosterHeadline(post.caption),
      variant,
      eyebrow,
    };
  }

  // Photo or video without a signed media/poster URL -> local JADOS cat artwork.
  return { kind: "cat" };
}

/** Deterministic local banner art for each club focus category. */
export function resolveClubArt(focus: ClubFocus): ClubArtDescriptor {
  switch (focus) {
    case "nutrition":
      return { kind: "image", src: "/meal-art/balanced-plate.webp" };
    case "recovery":
      return { kind: "image", src: "/meal-art/oats-porridge.webp" };
    case "running":
    case "strength":
    case "hybrid":
    default:
      return { kind: "runner" };
  }
}

/** Local visual art per Private Learning guide card (zero network fetches). */
export const LEARNING_GUIDE_ART: Record<string, ClubArtDescriptor> = {
  "protein-satiety": { kind: "image", src: "/meal-art/balanced-plate.webp" },
  "fuel-around-training": { kind: "runner" },
  "recovery-and-sleep": { kind: "image", src: "/meal-art/oats-porridge.webp" },
  "safe-recipe-adaptation": { kind: "image", src: "/meal-art/salad.webp" },
  "budget-protein-staples": { kind: "image", src: "/meal-art/eggs.webp" },
};
