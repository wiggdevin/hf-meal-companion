"use client";

import { useState } from "react";
import Link from "next/link";
import HeaderAvatar from "@/components/HeaderAvatar";
import { Art, Avatar, Icon, Kit, Wordmark } from "./Kit";
import type { SocialPostView, SocialProfilePublic } from "@/lib/social/types";

export default function CommunityTop({ posts, me, messages, profile, create, following, discover, saved, showSaved }: {
  posts: SocialPostView[]; me: SocialProfilePublic | null; messages?: () => void; profile: () => void;
  create: () => void; following: () => void; discover: () => void; saved: boolean; showSaved: () => void;
}) {
  const [invite, setInvite] = useState(true);
  const [shareLink, setLink] = useState("");
  const people = new Map(posts.filter((p) => p.author.isFollowing).map((p) => [p.author.publicProfileId, p]));
  async function share() {
    const url = new URL("/community", window.location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: "Join me on JADOS", url });
      else setLink(url);
    } catch (e) { if ((e as Error).name !== "AbortError") setLink(url); }
  }
  return <Kit screen="community" className="community-top">
    <div className="socialTop">
      <div className="head">
        {messages
          ? <button aria-label="Direct messages" type="button" onClick={messages}><Icon name="send" /></button>
          : <span className="size-11" aria-hidden="true" />}
        <Wordmark />
        <HeaderAvatar />
      </div>
      <div className="row">
        <button type="button" onClick={following}><b>Following ({me?.followingCount ?? people.size})</b></button>
        <button type="button" onClick={discover}>Circles <Icon name="down" size={15} /></button>
      </div>
      <div className="following">
        <button type="button" aria-label="Post" onClick={create}><Icon name="plus" /></button>
        {Array.from(people, ([id, post]) =>
          <button type="button" aria-label={`View @${post.author.handle}’s post`} key={id}
            onClick={() => document.getElementById("post-" + post.id)?.scrollIntoView({ block: "center" })}>
            <Avatar seed={id} />
          </button>)}
      </div>
      {invite && <div className="invite">
        <Art className="sparkle" name="sparkle" />
        <button type="button" onClick={share}>Share your invite with friends<br />and <b>bring them to JADOS</b></button>
        <svg aria-hidden="true" className="friend" viewBox="0 0 72 80" fill="currentColor">
          <circle cx="27" cy="23" r="16" /><path d="M6 80Q4 39 24 39L39 39Q59 43 55 80Z M40 44 55 23 42 20 61 9 71 13 70 42 64 33 51 57Z" />
        </svg>
        <button type="button" aria-label="Dismiss invite" onClick={() => setInvite(false)}><Icon name="x" /></button>
      </div>}
      {invite && shareLink && <input readOnly aria-label="Invite link" onFocus={(e) => e.target.select()} value={shareLink} />}
      <nav className="communityRow" aria-label="Community controls">
        <Link href="/community" className={!saved ? "selected" : ""} aria-label="Community home"
          aria-current={!saved ? "page" : undefined}
          onClick={() => { if (saved) showSaved(); window.scrollTo({ top: 0 }); }}><Icon name="today" /></Link>
        <button type="button" aria-label="Discover" onClick={discover}><Icon name="search" /></button>
        <button type="button" aria-label="Create a post" onClick={create}><Icon name="plus" /></button>
        <button type="button" aria-label="Show saved posts in this feed" aria-pressed={saved} className={saved ? "selected" : ""}
          onClick={showSaved}><Icon name="heart" /></button>
        <button type="button" aria-label="Profile & Flex Chips" onClick={profile}><Avatar seed={me?.publicProfileId} /></button>
      </nav>
    </div>
  </Kit>;
}
