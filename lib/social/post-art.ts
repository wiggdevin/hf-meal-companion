import { illustrativeMealImage } from "@/lib/today/meal-art";
import type { ClubFocus, SocialPostView } from "@/lib/social/types";

export type PostArtDescriptor =
  | { kind: "image"; src: string; fit: "cover" | "contain" }
  | { kind: "runner" }
  | { kind: "poster"; headline: string; variant: "hot" | "panel"; eyebrow: string }
  | { kind: "cat" };

export type ClubArtDescriptor = { kind: "image"; src: string } | { kind: "runner" };

function hashString(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) hash = (hash * 31 + input.charCodeAt(i)) >>> 0;
  return hash;
}

/** Deterministic local artwork for posts without uploaded media (zero external URLs). */
export function resolvePostArt(
  post: Pick<SocialPostView, "id" | "kind" | "caption" | "recipePayload" | "tribe">,
): PostArtDescriptor {
  if (post.kind === "routine") return { kind: "runner" };
  if (post.kind === "recipe") {
    const title = post.recipePayload?.title ?? post.caption;
    const matched = illustrativeMealImage(title, post.recipePayload?.ingredients ?? [])
      ?? illustrativeMealImage(post.caption, []);
    return matched
      ? { kind: "image", src: matched, fit: "cover" }
      : { kind: "image", src: "/jados/dish.svg", fit: "contain" };
  }
  if (post.kind === "tip") {
    const first = post.caption.trim().split(/\n+/)[0]?.trim() ?? "";
    const headline = !first ? "JADOS Community" : first.length > 76 ? `${first.slice(0, 73).trimEnd()}…` : first;
    return {
      kind: "poster",
      headline,
      variant: hashString(post.id) % 2 === 0 ? "hot" : "panel",
      eyebrow: post.tribe === "sweet" ? "SUGAR · TIP" : "SALT · TIP",
    };
  }
  return { kind: "cat" };
}

export function resolveClubArt(focus: ClubFocus): ClubArtDescriptor {
  if (focus === "nutrition") return { kind: "image", src: "/meal-art/balanced-plate.webp" };
  if (focus === "recovery") return { kind: "image", src: "/meal-art/oats-porridge.webp" };
  return { kind: "runner" };
}

export const LEARNING_GUIDE_ART: Record<string, ClubArtDescriptor> = {
  "protein-satiety": { kind: "image", src: "/meal-art/balanced-plate.webp" },
  "fuel-around-training": { kind: "runner" },
  "recovery-and-sleep": { kind: "image", src: "/meal-art/oats-porridge.webp" },
  "safe-recipe-adaptation": { kind: "image", src: "/meal-art/salad.webp" },
  "budget-protein-staples": { kind: "image", src: "/meal-art/eggs.webp" },
};
