"use client";

import { useRouter } from "next/navigation";
import DashFrame from "@/components/coach/DashFrame";
import DashPane from "@/components/coach/DashPane";
import type { ChatScope } from "@/components/dock/chat-scope";
import { lastTabHref } from "@/components/dock/TabCapsule";

export { cachedCoachThread, rememberCoachThread, resumeChat, subscribeCoachResume } from "@/components/coach/coach-resume";

const GLOBAL: ChatScope = { kind: "global" };
/** Dash with no page under it: a notification, a shared link or a sign-in leads here. Closing it goes to the last tab. */
export default function CoachScreen() {
  const router = useRouter();
  return <main className="fixed inset-0"><DashFrame>
    <DashPane scope={GLOBAL} onClose={() => router.push(lastTabHref())} /></DashFrame></main>;
}
