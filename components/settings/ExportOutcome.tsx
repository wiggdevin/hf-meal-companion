"use client";
/** What became of an export. It says only what is known, and keeps files that have not left the app one tap away. */
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { useButtonStatus } from "@/components/ui/useButtonStatus";
import { APP_NAME } from "@/lib/brand";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { isApplePhone } from "@/lib/device/phone-kind";
import { handOver, opensMenu, type Handed } from "@/lib/share-files";

type Step = "getting" | "failed" | Handed;
const gone = (step: Step) => step === "shared" || step === "downloaded";

export function useExport(account: AccountHandle | null) {
  const [now, setNow] = useState<{ files: File[]; step: Step } | null>(null);
  const hand = async (files: File[], again: boolean) => {
    if (!account || !isCurrent(account)) { setNow({ files: [], step: "failed" }); return; }
    // Some phones never answer when the menu is closed, so "ready" stands until they do.
    setNow({ files, step: opensMenu(files, again) ? "ready" : "getting" });
    const step = await handOver(files, again);
    // The menu of an earlier tap can answer last. It does not take back a file that is out.
    setNow((was) => (was?.files === files && !gone(was.step) ? { files, step } : was));
  };
  const get = async (button: ReturnType<typeof useButtonStatus>, read: (h: AccountHandle) => Promise<File[]>) => {
    setNow({ files: [], step: "getting" });
    const got = await button.run(async () => { if (!account) throw new Error("no account"); return read(account); });
    if (got.ok) await hand(got.value, false); else setNow({ files: [], step: "failed" });
  };
  /** They asked for a copy, and as far as we know they do not have it. */
  const unsaved = now !== null && !gone(now.step);
  return { now, get, unsaved, again: () => { if (now) void hand(now.files, true); } } as const;
}

export default function ExportOutcome({ of: { now, again } }: { of: ReturnType<typeof useExport> }) {
  const line = useRef<HTMLParagraphElement>(null), button = useRef<HTMLButtonElement>(null), tapped = useRef(false), step = now?.step ?? "getting";
  // The button leaves the screen when its file is out, and for a moment before a refusal. Focus goes to the line that says so, or back to the button.
  useEffect(() => {
    if (!gone(step) && step !== "refused") return;
    if (tapped.current && document.activeElement === document.body) (line.current ?? button.current)?.focus();
    tapped.current = false;
  }, [step]);
  if (!now || step === "getting") return null;
  if (step === "failed") return <Notice tone="error" title="Could not download. Try again." />;
  const [it, is] = now.files.length > 1 ? ["files", "are"] : ["file", "is"], save = `Save the ${it}`;
  const words: Record<Exclude<Handed, "refused">, string> = {
    shared: `Shared. Check that the ${it} ${is} where you sent ${it === "file" ? "it" : "them"}.`,
    downloaded: `Download started. Look for the ${it} in your downloads.`,
    ready: `Your ${it} ${is} ready. Tap ${save}${isApplePhone() ? ", then Save to Files" : ""}.`,
    closed: `Not saved yet. Tap ${save} to try again.`,
    open: "The share menu is open already. If you do not see it, close this app and open it again.",
  };
  return <>
    {step === "refused" ? <Notice tone="error" title={`This app could not save the ${it}.`}>Try again, or open {APP_NAME} in Safari and download there.</Notice>
      : <p ref={line} tabIndex={-1} role="status" className="m-0 text-caption text-graphite outline-none">{words[step]}</p>}
    {!gone(step) && <Button ref={button} variant="primary" block onClick={() => { tapped.current = true; again(); }}>{save}</Button>}
  </>;
}
