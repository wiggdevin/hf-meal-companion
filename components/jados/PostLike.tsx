"use client";

import { useEffect, useRef } from "react";
import { Icon } from "./Kit";
import { phoneMotion, tapFeedback } from "./phone-motion";

/** Animate only a change confirmed by the post model, never a feed refresh or initial mount. */
export default function PostLike({
  liked,
  count,
  toggle,
}: {
  liked: boolean;
  count: number;
  toggle: () => void;
}) {
  const pending = useRef<boolean | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (pending.current !== liked) return;
    pending.current = null;
    tapFeedback(liked ? "light" : "select");
    if (!phoneMotion()) return;
    button.current?.querySelector("svg")?.animate?.(
      [
        { transform: "scale(.78)" },
        { transform: "scale(1.26)", offset: 0.44 },
        { transform: "scale(.94)", offset: 0.74 },
        { transform: "scale(1)" },
      ],
      { duration: 360, easing: "cubic-bezier(0.22, 1.28, 0.36, 1)" },
    );
    button.current?.querySelector("span")?.animate?.(
      [
        { transform: `translateY(${liked ? "65%" : "-65%"}) scale(.82)`, opacity: 0 },
        { transform: "translateY(-6%) scale(1.12)", opacity: 1, offset: 0.65 },
        { transform: "translateY(0) scale(1)", opacity: 1 },
      ],
      { duration: 320, easing: "cubic-bezier(0.22, 1.28, 0.36, 1)" },
    );
  }, [liked]);

  return (
    <button
      ref={button}
      type="button"
      className="post-like"
      aria-pressed={liked}
      aria-label={`Like post (${count})`}
      onClick={() => {
        pending.current = !liked;
        toggle();
      }}
    >
      <Icon name="heart" />
      <span>{count}</span>
    </button>
  );
}
