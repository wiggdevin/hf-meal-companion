"use client";

import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Tag from "@/components/ui/Tag";
import type { SocialProfilePublic } from "@/lib/social/types";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Who the posts below are from. Until the answer is in, or when the person is gone, it holds the way back only. */
export default function PersonHeader({ handle, person, isSelf, blocking, onBack, onFollow, onMessage, onReport, onBlock }: {
  handle: string; person: SocialProfilePublic | null; isSelf: boolean; blocking: boolean; onBack: () => void;
  onFollow: (p: SocialProfilePublic) => void; onMessage: (p: SocialProfilePublic) => void;
  onReport: (p: SocialProfilePublic) => void; onBlock: (p: SocialProfilePublic) => void;
}) {
  return (
    <div id="community-person" role="region" aria-label={`Profile of @${handle}`} tabIndex={-1} className="order-first px-3.5 pb-3 outline-none"><CardFrame
      size="md"
      title={person?.displayName ?? `@${handle}`}
      meta={person && [`@${handle}`, person.tribe === "sweet" ? "Sugar" : "Salt", person.city].filter(Boolean).join(" · ")}
      aside={<Button variant="ghost" size="sm" onClick={onBack}>All posts</Button>}
    >
      {person && (
        <div className="flex flex-col gap-3 pt-2">
          {person.bio && <p className="m-0 break-words text-body-md text-graphite">{person.bio}</p>}
          <p className="m-0 text-caption text-muted">
            {count(person.followerCount, "follower")} · {person.followingCount} following
          </p>
          {person.badges.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {person.badges.map((b) => <Tag key={b.metric} tone="sage" size="md">{b.displayValue}</Tag>)}
            </div>
          )}
          {!isSelf && (
            <div className="flex flex-wrap gap-2">
              <Button variant={person.isFollowing ? "secondary" : "primary"} size="sm" aria-pressed={Boolean(person.isFollowing)}
                onClick={() => onFollow(person)}>{person.isFollowing ? "Following" : "Follow"}</Button>
              <Button variant="secondary" size="sm" onClick={() => onMessage(person)}>Message</Button>
              <Button variant="ghost" size="sm" onClick={() => onReport(person)}>Report</Button>
              <Button variant="ghost" size="sm" disabled={blocking} onClick={() => onBlock(person)}>Block</Button>
            </div>
          )}
        </div>
      )}
    </CardFrame></div>
  );
}
