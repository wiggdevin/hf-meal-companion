"use client";
import dynamic from "next/dynamic";
/** The card and the way to Community load only when a post is on the screen. */
export default dynamic(() => import("@/components/social/PostDraft"), {
  ssr: false, loading: () => <p role="status" className="m-0 text-caption text-muted">Loading your post…</p>,
});
