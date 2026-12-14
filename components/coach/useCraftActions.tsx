"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { parseCraftIntent, type CraftIntent, type CraftRef } from "@/lib/coach/craft-intent";

const CraftActions = dynamic(() => import("./CraftActions"), {
  loading: () => <p role="status">Opening local coach…</p>,
});

/** Keep the last reference in this account and conversation, never in chat or browser storage. */
export function useCraftActions(h: AccountHandle | null, userId: string, thread: string | null) {
  const demo = process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_CRAFT_DEMO === "1"
    && process.env.NEXT_PUBLIC_SUPABASE_URL === "http://127.0.0.1:57321";
  const [local, setLocal] = useState<{ key: string; thread: string | null; intent: CraftIntent } | null>(null);
  const [selection, setSelection] = useState<CraftRef>();
  const [sending, setSending] = useState(false);
  const clear = () => { setLocal(null); setSelection(undefined); };
  const askLocal = useCallback((text: string) => {
    if (sending || !demo || !h || h.userId !== userId || !isCurrent(h)) return false;
    const intent = parseCraftIntent(text) ?? { action: "help" };
    if (local?.thread !== thread || !/\b(that|this)\b/i.test(text)) setSelection(undefined);
    setLocal({ key: crypto.randomUUID(), thread, intent });
    return true;
  }, [demo, h, userId, local, thread, sending]);
  const card = demo && h && local && local.thread === thread
    ? <CraftActions key={local.key} h={h} intent={local.intent} selected={selection}
        remember={setSelection} clear={clear} sending={sending} setSending={setSending} /> : null;
  return { demo, askLocal, card };
}

export function CraftWelcome({ send, disabled }: { send: (text: string) => boolean; disabled: boolean }) {
  return <CardFrame as="section" title="Try the local coach" titleAs="h2" size="sm">
    <div className="flex min-w-0 flex-col gap-2">
      <p className="m-0 text-caption text-muted">
        Use a sample account. These requests run locally and stay out of chat history.
      </p>
      {["Show my lifts", "Show my runs", "Show my shared cards", "Make a two day dumbbell program",
        "Review my targets"].map(request => <Button key={request} variant="secondary" disabled={disabled}
          onClick={() => send(request)}><span className="whitespace-normal">{request}</span></Button>)}
      <p className="m-0 text-caption text-muted">
        After choosing a lift, try “share that lift with @craft_viewer”. You’ll see the card before you share.
      </p>
    </div>
  </CardFrame>;
}
