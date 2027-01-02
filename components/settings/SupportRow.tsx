"use client";
import { useEffect, useState } from "react";
import { onAccountGone, onAccountReady } from "@/lib/device/account";
import { askSupport } from "@/lib/support/client";
import ActionRow from "./ActionRow";

/** The way to the messages from Settings, for the accounts that read them. The server answers nobody else, and then nothing is drawn. */
export default function SupportRow() {
  const [answer, setAnswer] = useState<{ open: number | null } | null>(null);
  useEffect(() => {
    let live = true;
    const ready = onAccountReady(() => { askSupport<{ open: number | null }>("?show=count").then((next) => { if (live) setAnswer(next); }, () => {}); });
    const gone = onAccountGone(() => setAnswer(null));
    return () => { live = false; ready(); gone(); };
  }, []);
  return answer && <ActionRow label="Messages from people" href="/support/review"
    value={answer.open === null ? undefined : answer.open === 0 ? "None open" : `${answer.open} open`} />;
}
