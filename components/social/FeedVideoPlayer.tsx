"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import type { SocialPostView } from "@/lib/social/types";

export default function FeedVideoPlayer({
  post,
  active,
}: {
  post: SocialPostView;
  active: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !active) return;
    el.muted = muted;
    if (paused) {
      el.pause();
    } else {
      void el.play().catch(() => {});
    }
  }, [active, muted, paused]);

  if (!post.mediaUrl) return null;

  return (
    <div className="reel-player post-video-bg">
      {active ? (
        <video
          ref={videoRef}
          src={post.mediaUrl}
          poster={post.posterUrl ?? undefined}
          onDurationChange={(event) =>
            setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)
          }
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          autoPlay
          muted={muted}
          loop
          playsInline
          aria-label={`Video post by @${post.author.handle}`}
          className="portrait"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center bg-well-dark text-caption text-paper"
          data-video-standby={post.id}
        >
          {post.posterUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- dynamic signed poster URL
            <img
              src={post.posterUrl}
              alt={post.caption}
              className="h-full w-full object-cover"
            />
          ) : (
            <span>Scroll to play video</span>
          )}
        </div>
      )}
      {active && (
        <div className="transport post-video-transport">
          <button
            type="button"
            aria-label={paused ? "Play video" : "Pause video"}
            onClick={() => setPaused((prev) => !prev)}
          >
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
          </button>
          <time>{Math.floor(time / 60)}:{String(Math.floor(time % 60)).padStart(2, "0")}</time>
          <input
            type="range"
            aria-label="Scrub story"
            min={0}
            max={duration}
            step={0.1}
            value={time}
            disabled={!duration}
            onChange={(event) => {
              if (videoRef.current) videoRef.current.currentTime = event.currentTarget.valueAsNumber;
            }}
          />
          <button
            type="button"
            aria-label={muted ? "Unmute video" : "Mute video"}
            onClick={() => setMuted((prev) => !prev)}
          >
            {muted ? <VolumeX size={14} aria-hidden="true" /> : <Volume2 size={14} aria-hidden="true" />}
          </button>
        </div>
      )}
    </div>
  );
}
