import { expect, it } from "vitest";
import { filterDiscoverPosts } from "@/components/social/DiscoverChips";
import { makePost } from "./_ui-harness";

const isQuick = (tag: string) => filterDiscoverPosts([makePost({ caption: "Slow oats", tags: [tag] })], "quick", "").length === 1;

it.each(["quick", "Quick-meals", "quickmeals", "super_quick", "superquick", "fast", "fast-lunch", "express", "15min", "15-minute-meals", "20_min", "under20min", "under15minutes", "20 minutes"])(
  "Quick shows a post tagged %s", (tag) => expect(isQuick(tag)).toBe(true),
);
it.each(["breakfast", "intermittent-fasting", "2026", "120g-protein", "120min", "under-15-dollars", "lunch"])(
  "Quick does not show a post only because it is tagged %s", (tag) => expect(isQuick(tag)).toBe(false),
);
