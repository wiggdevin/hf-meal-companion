"use client";
import type { ActionFeedbackNotice } from "@/components/ui/ActionFeedback";

/** Opens the phone's share sheet, else copies. Says something only when the share sheet has not. `what` names what is shared. */
export async function copyOrShare(title: string, text: string, what = "Your list"): Promise<ActionFeedbackNotice | null> {
  if (typeof navigator.share === "function") {
    try { await navigator.share({ title, text }); return null; }
    catch (cause) { if ((cause as { name?: string } | null)?.name === "AbortError") return null; }
  }
  try { await navigator.clipboard.writeText(text); return { tone: "success", message: `${what} is copied.` }; }
  catch { return { tone: "error", message: `${what} could not be copied.` }; }
}
