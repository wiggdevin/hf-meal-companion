"use client";
/** Client feedback submission, previous-screen memory, and account-scoped draft storage. */
import { jsonInit } from "@/lib/client-http";
import { FEEDBACK_PATH, type FeedbackBody } from "@/lib/feedback";
import { accountFetch, accountKey, currentAccountOrNull, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
export type FeedbackOutcome = "sent" | "rate_limited" | "signed_out" | "failed";
export async function sendFeedback(
  h: AccountHandle, body: FeedbackBody, opts: { fetchImpl?: typeof fetch } = {},
): Promise<FeedbackOutcome> {
  try {
    const res = await accountFetch(h, FEEDBACK_PATH,
      jsonInit("POST", body, { cache: "no-store", credentials: "same-origin" }),
      { budget: "prefs", fetchImpl: opts.fetchImpl });
    return res.status === 201 ? "sent" : res.status === 429 ? "rate_limited" : res.status === 401 ? "signed_out" : "failed";
  } catch (e) { rethrowAccountChanged(e); return "failed"; }
}
let lastScreen: string | null = null;
export function noteScreen(pathname: string | null): void {
  if (!pathname || pathname === "/settings" || pathname.startsWith("/settings/")) return;
  if (pathname === "/privacy" || pathname === "/sign-in" || pathname.startsWith("/auth/")) return;
  lastScreen = pathname;
}
export const lastScreenBeforeSettings = (): string | null => lastScreen;
const draftKey = () => {
  const h = currentAccountOrNull();
  return h === null ? null : accountKey(h, "feedback-draft");
};
export function readFeedbackDraft(): string {
  const key = draftKey();
  try { return key === null ? "" : sessionStorage.getItem(key) ?? ""; } catch { return ""; }
}
export function writeFeedbackDraft(text: string): void {
  const key = draftKey();
  if (key === null) return;
  try { if (text === "") sessionStorage.removeItem(key); else sessionStorage.setItem(key, text); } catch { /* optional */ }
}
