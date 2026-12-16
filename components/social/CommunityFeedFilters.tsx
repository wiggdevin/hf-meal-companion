"use client";

import Discover from "@/components/jados/Discover";
import Chip from "@/components/ui/Chip";
import SearchField from "@/components/ui/SearchField";
import Tag from "@/components/ui/Tag";
import type { FeedTab } from "@/components/social/social-client";
import type { SocialCircle, SocialPostView, SocialProfilePublic } from "@/lib/social/types";

const QUICK_CIRCLES: { slug: string; label: string; city?: string }[] = [
  { slug: "la-lunches", label: "Healthy Lunches in LA", city: "Los Angeles" },
  { slug: "under-8-meals", label: "Under $8 Meals" },
  { slug: "fitness-routines", label: "Fitness Routines" },
  { slug: "high-protein-recipes", label: "High-Protein Recipes" },
];

export default function CommunityFeedFilters({
  visiblePosts,
  profile,
  tab,
  circles,
  activeCircle,
  searchQuery,
  onTabChange,
  onCircleToggle,
  onSearchChange,
}: {
  visiblePosts: SocialPostView[];
  profile: SocialProfilePublic | null;
  tab: FeedTab;
  circles: SocialCircle[];
  activeCircle: string | null;
  searchQuery: string;
  onTabChange: (next: FeedTab) => void;
  onCircleToggle: (slug: string) => void;
  onSearchChange: (value: string) => void;
}) {
  const circleChips = circles.length > 0
    ? circles.map((c) => ({ slug: c.slug, label: c.name }))
    : QUICK_CIRCLES;

  return (
    <>
      {visiblePosts.length > 0 && <Discover posts={visiblePosts} />}
      <div className="flex flex-col gap-2" id="feed-filters">
        {profile && (
          <Tag tone={profile.tribe === "sweet" ? "yellow" : "olive"}>
            {profile.tribe === "sweet" ? "Sugar" : "Salt"}
          </Tag>
        )}
        <div role="group" aria-label="Feed filter" className="pill-in flex gap-1 rounded-full p-1">
          {([
            { id: "for_you", label: "For You" },
            { id: "sweet", label: "Sweet (Sugar)" },
            { id: "salty", label: "Salty (Salt)" },
            { id: "following", label: "Following" },
          ] as const).map((item) => (
            <Chip
              key={item.id}
              selected={tab === item.id}
              onClick={() => onTabChange(item.id)}
            >
              {item.label}
            </Chip>
          ))}
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Circles">
          {circleChips.map((circle) => (
            <Chip
              key={circle.slug}
              selected={activeCircle === circle.slug}
              onClick={() => onCircleToggle(circle.slug)}
            >
              {circle.label}
            </Chip>
          ))}
        </div>

        <SearchField
          id="community-search"
          label="Search city or tag"
          value={searchQuery}
          onValueChange={onSearchChange}
          placeholder='Search city or tag (e.g. "LA", "under $8")'
        />
      </div>
    </>
  );
}
