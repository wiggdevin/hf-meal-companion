"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { getFreshMediaUrl } from "@/components/social/social-client";
import type { SocialPostView } from "@/lib/social/types";

export default function FeedVideoPlayer({ post, active }: { post: SocialPostView; active: boolean }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(false);
  const [fresh, setFresh] = useState<{ from: string | null; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const renewedAtRef = useRef(0);
  const src = fresh?.from === post.mediaUrl ? fresh.url : post.mediaUrl;

  // The link in the feed expires while the person reads, so a video that fails gets a new link by itself.
  // Not twice in four minutes: a damaged file starts, fails and would start again without an end.
  async function renewLink() {
    renewedAtRef.current = Date.now();
    setFailed(false);
    const url = await getFreshMediaUrl(post).catch(() => null);
    if (url && url !== src) setFresh({ from: post.mediaUrl, url }); else setFailed(true);
  }

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !active) return;
    el.muted = muted;
    if (paused) el.pause(); else void el.play().catch(() => {});
  }, [active, muted, paused, src]);

  if (!src) return null;
  return (
    <>
      <div className="reel-player post-video-bg">
        {active ? (
          <video
            ref={videoRef} src={src} poster={post.posterUrl ?? undefined} autoPlay muted={muted} loop playsInline
            onDurationChange={(e) => {
              setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0);
              setTime(e.currentTarget.currentTime);
            }}
            onLoadedData={() => setFailed(false)}
            onError={() => { if (Date.now() - renewedAtRef.current < 240_000) setFailed(true); else void renewLink(); }}
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            aria-label={`Video post by @${post.author.handle}`} className="portrait"
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center bg-well-dark text-caption text-paper"
            data-video-standby={post.id}
          >
            {post.posterUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- dynamic signed poster URL
              <img src={post.posterUrl} alt={post.caption} className="h-full w-full object-cover" />
            ) : <span>Scroll to play video</span>}
          </div>
        )}
      </div>
      {/* The caption and action layers cover the picture, so the controls are a layer of their own, last in the card.
          They keep their space while hidden: a card that grew when it became active would move the feed. */}
      <div className={`media-card-layer post-video-transport order-last${active ? "" : " invisible"}`}>
        {failed ? (
          <>
            <span role="status" className="flex-1 text-tiny">This video could not load.</span>
            <button type="button" className="min-h-11 px-2 text-tiny font-semibold" onClick={() => { void renewLink(); }}>Try again</button>
          </>
        ) : (
          <>
            <button type="button" aria-label={paused ? "Play video" : "Pause video"} onClick={() => setPaused((p) => !p)}>
              {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            </button>
            <time className="font-mono text-tiny">{Math.floor(time / 60)}:{String(Math.floor(time % 60)).padStart(2, "0")}</time>
            <input
              type="range" aria-label="Scrub story" min={0} max={duration} step={0.1} value={time} disabled={!duration}
              onChange={(e) => { if (videoRef.current) videoRef.current.currentTime = e.currentTarget.valueAsNumber; }}
            />
            <button type="button" aria-label={muted ? "Unmute video" : "Mute video"} onClick={() => setMuted((m) => !m)}>
              {muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
            </button>
          </>
        )}
      </div>
    </>
  );
}
