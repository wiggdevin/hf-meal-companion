"use client";

import { useEffect, useRef, useState } from "react";
import { generateWeekSummary } from "@/lib/summary";
import type { ResolvedDay } from "@/lib/types";
import Button from "@/components/ui/Button";
import { CONFIRM_MS, ERROR_MS } from "@/components/ui/useButtonStatus";

export type ShareStatus = "idle" | "empty" | "copied" | "error";

export const statusForEmptyShare = (text: string): ShareStatus | null => (text ? null : "empty");

const LABELS: Record<ShareStatus, string> = {
  idle: "Share my week",
  empty: "Nothing to share yet",
  copied: "Copied — ready to paste",
  error: "Couldn't copy — try again",
};
export const shareButtonLabel = (status: ShareStatus): string => LABELS[status] ?? LABELS.idle;

export function shareFailure(error: unknown): "cancelled" | "clipboard" {
  const name = error instanceof Error || (typeof error === "object" && error !== null && "name" in error)
    ? String((error as { name: unknown }).name) : "";
  return name === "AbortError" ? "cancelled" : "clipboard";
}

export default function ShareButton({ weekDays, today }: { weekDays: ResolvedDay[]; today: string }) {
  const [status, setStatus] = useState<ShareStatus>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const show = (next: ShareStatus, ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    setStatus(next);
    timer.current = setTimeout(() => { timer.current = null; setStatus("idle"); }, ms);
  };

  async function handleShare() {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    setStatus("idle");
    const text = generateWeekSummary(weekDays, today);
    const emptyStatus = statusForEmptyShare(text);
    if (emptyStatus) { show(emptyStatus, ERROR_MS); return; }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try { await navigator.share({ text }); return; }
      catch (error) { if (shareFailure(error) === "cancelled") return; }
    }
    try { await navigator.clipboard.writeText(text); show("copied", CONFIRM_MS); }
    catch { show("error", ERROR_MS); }
  }

  return (
    <Button variant="primary" block onClick={handleShare}
      status={status === "copied" ? "success" : status === "error" || status === "empty" ? "error" : "idle"}
      confirmLabel={LABELS.copied} errorLabel={LABELS[status === "empty" ? "empty" : "error"]}>
      {LABELS.idle}
    </Button>
  );
}
