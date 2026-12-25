"use client";
import dynamic from "next/dynamic";
/** Loads only when a card with products is on the screen. */
export default dynamic(() => import("@/components/shopping/ShopProducts"), {
  ssr: false, loading: () => <p role="status" className="m-0 text-caption text-muted">Loading the products…</p>,
});
