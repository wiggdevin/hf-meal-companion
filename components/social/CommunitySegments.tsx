"use client";

export type CommunitySegment = "for_you" | "following" | "discover" | "clubs";

const SEGMENTS: readonly { id: CommunitySegment; label: string; ariaLabel?: string }[] = [
  { id: "for_you", label: "For You" },
  { id: "following", label: "Following" },
  { id: "discover", label: "Discover" },
  { id: "clubs", label: "Clubs", ariaLabel: "Clubs & Challenges" },
];

export default function CommunitySegments({
  active,
  onSelect,
}: {
  /** Null while a list of the member's own is open. */
  active: CommunitySegment | null;
  onSelect: (next: CommunitySegment) => void;
}) {
  return (
    <div role="group" aria-label="Community view" className="community-segments">
      {SEGMENTS.map((seg) => (
        <button
          key={seg.id}
          type="button"
          className="community-segment-btn min-h-11"
          aria-label={seg.ariaLabel}
          aria-pressed={active === seg.id}
          onClick={() => onSelect(seg.id)}
        >
          {seg.label}
        </button>
      ))}
    </div>
  );
}
