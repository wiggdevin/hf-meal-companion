/** What Discover asks for, and which posts answer it. The server applies it, so it holds for every page. */
import type { SocialPostView } from "@/lib/social/types";
import { workoutLines, type SharedWorkout } from "@/lib/social/workout";

export const DISCOVER_PICKS = ["high_protein", "quick", "routines"] as const;
export type DiscoverPick = (typeof DISCOVER_PICKS)[number];
export type DiscoverFilter = DiscoverPick | "all" | "under_8" | "sweet" | "salty";
/** `price` and `text` are kept as typed. */
export type DiscoverQuery = { filter: DiscoverFilter; price: string; text: string };
export const DISCOVER_ALL: DiscoverQuery = { filter: "all", price: "", text: "" };

export const toCents = (maxPrice: string): number | null => {
  const num = maxPrice.trim() === "" ? NaN : Number(maxPrice);
  return Number.isFinite(num) && num >= 0 ? Math.min(99_999, Math.round(num * 100)) : null;
};
export const isDiscoverPick = (f: string): f is DiscoverPick => (DISCOVER_PICKS as readonly string[]).includes(f);

/** Whether a query can leave posts out, or order them in its own way. Sweet and Salty are plain feeds. */
export const isSearch = ({ q, pick, maxCostCents }: { q?: string; pick?: DiscoverPick; maxCostCents?: number }): boolean =>
  Boolean(q || pick) || maxCostCents !== undefined;
/** The feed request for a query. With nothing chosen it is the plain For You request. */
export function discoverParams({ filter, price, text }: DiscoverQuery) {
  // A typed price takes the place of $8.
  const maxCostCents = toCents(price) ?? (filter === "under_8" ? 800 : undefined);
  return {
    filter: filter === "sweet" || filter === "salty" ? filter : "for_you" as const,
    maxCostCents, sort: maxCostCents === undefined ? undefined : "price" as const,
    pick: isDiscoverPick(filter) ? filter : undefined, q: text.trim() || undefined,
  };
}

type Searched = Pick<SocialPostView, "kind" | "caption" | "city" | "recipePayload"> & { workout?: SharedWorkout | null } & { tags: readonly string[] };

export function matchesPick(post: Searched, pick: DiscoverPick): boolean {
  switch (pick) {
    case "high_protein": return (post.recipePayload?.proteinG ?? 0) >= 30 || post.tags.some((t) => /protein/i.test(t));
    case "quick":
      // "breakfast", "2026" and "120g-protein" say nothing about time.
      return post.tags.some((t) => /quick|\b(fast|express)\b|(^|\D)(15|20) ?min/i.test(t.replace(/[_-]/g, " ")))
        || /\b(quick|fast|15[\s-]?min|20[\s-]?min)\b/i.test(post.caption);
    case "routines": return post.kind === "routine";
  }
}

/** Some letters become many, so the length is limited after that step. */
const words = (text: string) => text.normalize("NFKD").slice(0, 6000).replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Every typed word starts a word of the caption, the recipe, the workout, a tag or the city, so "oat" finds oats and not goat.
 *  A text without a word finds nothing. */
export function textMatcher(text: string): (post: Searched) => boolean {
  const typed = words(text);
  return (post) => {
    const recipe = post.recipePayload;
    const said = words([post.caption, post.city, recipe?.title, ...post.tags, ...(recipe?.ingredients ?? []).map((i) => i.name), ...(post.workout ? workoutLines(post.workout) : [])].filter(Boolean).join(" "));
    return typed.length > 0 && typed.every((start) => said.some((word) => word.startsWith(start)));
  };
}
