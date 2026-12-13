"use client";

import { useEffect, useRef } from "react";
import { Icon } from "./Kit";
import { phoneMotion, tapFeedback } from "./phone-motion";

/** Animate only a change confirmed by the post model, never a feed refresh or initial mount. */
export default function PostLike({ liked, count, toggle }: { liked: boolean; count: number; toggle: () => void }) {
  const pending = useRef<boolean | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (pending.current !== liked) return;
    pending.current = null;
    if (!phoneMotion()) return;
    tapFeedback(liked ? "light" : "select");
    button.current?.querySelector("svg")?.animate?.([
      { transform: "scale(.78)" }, { transform: "scale(1.23)", offset: .47 }, { transform: "scale(1)" },
    ], { duration: 270, easing: "ease-out" });
    button.current?.querySelector("span")?.animate?.([
      { transform: "translateY(" + (liked ? "65%" : "-65%") + ")", opacity: 0 },
      { transform: "translateY(0)", opacity: 1 },
    ], { duration: 180, easing: "ease-out" });
  }, [liked]);
  return <button ref={button} type="button" className="post-like" aria-pressed={liked}
    aria-label={`Like post (${count})`} onClick={() => { pending.current = !liked; toggle(); }}>
    <Icon name="heart" /><span>{count}</span>
  </button>;
}
