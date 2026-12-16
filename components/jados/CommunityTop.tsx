"use client";

import { useState } from "react";
import HeaderAvatar from "@/components/HeaderAvatar";
import CommunitySegments, {
  type CommunitySegment,
} from "@/components/social/CommunitySegments";
import { Art, Avatar, Icon, Kit, Wordmark } from "./Kit";
import type { SocialPostView, SocialProfilePublic } from "@/lib/social/types";

export default function CommunityTop({
  posts,
  me,
  messages,
  profile,
  create,
  following,
  discover,
  saved,
  showSaved,
  activeSegment = "for_you",
  onSelectSegment,
}: {
  posts: SocialPostView[];
  me: SocialProfilePublic | null;
  messages?: () => void;
  profile: () => void;
  create: () => void;
  following: () => void;
  discover: () => void;
  saved: boolean;
  showSaved: () => void;
  activeSegment?: CommunitySegment;
  onSelectSegment?: (next: CommunitySegment) => void;
}) {
  const [invite, setInvite] = useState(true);
  const [shareLink, setLink] = useState("");
  const people = new Map(
    posts.filter((p) => p.author.isFollowing).map((p) => [p.author.publicProfileId, p]),
  );

  async function share() {
    const url = new URL("/community", window.location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: "Join me on JADOS", url });
      else setLink(url);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setLink(url);
    }
  }

  function handleSegment(next: CommunitySegment) {
    if (onSelectSegment) {
      onSelectSegment(next);
      return;
    }
    if (next === "following") following();
    else if (next === "discover") discover();
    else if (next === "for_you") {
      if (saved) showSaved();
      window.scrollTo({ top: 0 });
    }
  }

  return (
    <Kit screen="community" className="community-top">
      <div className="socialTop">
        <div className="head">
          {messages ? (
            <button aria-label="Direct messages" type="button" onClick={messages}>
              <Icon name="send" />
            </button>
          ) : (
            <span className="size-11" aria-hidden="true" />
          )}
          <Wordmark />
          <HeaderAvatar />
        </div>

        <div className="row">
          <button type="button" onClick={following}>
            <b>Following ({me?.followingCount ?? people.size})</b>
          </button>
          <button type="button" onClick={discover}>
            Circles <Icon name="down" size={15} />
          </button>
        </div>

        <div className="following">
          <button type="button" aria-label="Post" onClick={create}>
            <Icon name="plus" />
          </button>
          {Array.from(people, ([id, post]) => (
            <button
              type="button"
              aria-label={`View @${post.author.handle}’s post`}
              key={id}
              onClick={() =>
                document.getElementById(`post-${post.id}`)?.scrollIntoView({ block: "center" })
              }
            >
              <Avatar seed={id} />
            </button>
          ))}
        </div>

        {invite && (
          <div className="invite">
            <Art className="sparkle" name="sparkle" />
            <button type="button" onClick={share}>
              Share your invite with friends
              <br />
              and <b>bring them to JADOS</b>
            </button>
            <svg
              aria-hidden="true"
              className="friend"
              viewBox="0 0 72 80"
              fill="currentColor"
            >
              <circle cx="27" cy="23" r="16" />
              <path d="M6 80Q4 39 24 39L39 39Q59 43 55 80Z M40 44 55 23 42 20 61 9 71 13 70 42 64 33 51 57Z" />
            </svg>
            <button
              type="button"
              aria-label="Dismiss invite"
              onClick={() => setInvite(false)}
            >
              <Icon name="x" />
            </button>
          </div>
        )}

        {invite && shareLink && (
          <input
            readOnly
            aria-label="Invite link"
            onFocus={(e) => e.target.select()}
            value={shareLink}
          />
        )}

        <nav className="communityRow" aria-label="Community controls">
          <CommunitySegments active={activeSegment} onSelect={handleSegment} />
          <div className="community-top-actions">
            <button
              type="button"
              className="community-action-pill"
              aria-label="Create a post"
              onClick={create}
            >
              <Icon name="plus" size={18} />
              <span>Post</span>
            </button>
            <div className="community-top-actions-right">
              <button
                type="button"
                className="community-icon-btn"
                aria-label="Show saved posts in this feed"
                aria-pressed={saved}
                onClick={showSaved}
              >
                <Icon name="heart" size={18} />
              </button>
              <button
                type="button"
                className="community-icon-btn"
                aria-label="Profile & Flex Chips"
                onClick={profile}
              >
                <Avatar seed={me?.publicProfileId} />
              </button>
            </div>
          </div>
        </nav>
      </div>
    </Kit>
  );
}
