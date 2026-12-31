"use client";
/** What became of an export. It says only what is known, and keeps a file that has not left the app one tap away. */
import { useEffect, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { useButtonStatus } from "@/components/ui/useButtonStatus";
import { APP_NAME } from "@/lib/brand";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { isApplePhone } from "@/lib/device/phone-kind";
import { handOver, opensMenu, type Handed } from "@/lib/share-files";

type Step = "getting" | "failed" | Handed;
/** `missing`: the parts of the account that are not in the file, because they could not be read. */
type Got = { file: File; missing?: string };
export type Exporting = ReturnType<typeof useExport>;
const gone = (step: Step) => step === "shared" || step === "downloaded";

export function useExport(account: AccountHandle | null) {
  const [now, setNow] = useState<{ got: Got | null; step: Step } | null>(null);
  const hand = async (got: Got, again: boolean) => {
    if (!account || !isCurrent(account)) { setNow({ got: null, step: "failed" }); return; }
    // Some phones never answer when the menu is closed, so "ready" stands until they do.
    setNow({ got, step: opensMenu(got.file, again) ? "ready" : "getting" });
    const step = await handOver(got.file, again);
    // The menu of an earlier tap can answer last. It does not take back a file that is out.
    setNow((was) => (was?.got === got && !gone(was.step) ? { got, step } : was));
  };
  /** Ends when the file is read, not when the share menu answers: some never do. */
  const get = async (button: ReturnType<typeof useButtonStatus>, read: (h: AccountHandle) => Promise<Got>) => {
    setNow({ got: null, step: "getting" });
    const out = await button.run(async () => { if (!account) throw new Error("no account"); return read(account); });
    if (out.ok) void hand(out.value, false); else setNow({ got: null, step: "failed" });
  };
  /** They asked for a copy, and as far as we know they do not have it. */
  const unsaved = now !== null && !gone(now.step);
  return { now, get, unsaved, again: () => { if (now?.got) void hand(now.got, true); } } as const;
}

const WORDS: Record<Exclude<Handed, "refused" | "ready">, string> = {
  shared: "Shared. Check that the file is where you sent it.",
  downloaded: "Download started. Look for the file in your downloads.",
  closed: "Not saved yet. Tap Save the file to try again.",
  open: "The share menu is open already. If you do not see it, close this app and open it again.",
};
export default function ExportOutcome({ of: { now, again } }: { of: Exporting }) {
  const line = useRef<HTMLParagraphElement>(null), button = useRef<HTMLButtonElement>(null), tapped = useRef(false), step = now?.step ?? "getting";
  // The button leaves the screen when its file is out, and for a moment before a refusal. Focus goes to the line that says so, or back to the button.
  useEffect(() => {
    if (!gone(step) && step !== "refused") return;
    if (tapped.current && document.activeElement === document.body) (line.current ?? button.current)?.focus();
    tapped.current = false;
  }, [step]);
  if (!now || step === "getting") return null;
  if (step === "failed") return <Notice tone="error" title="Could not download. Try again." />;
  return <>
    {step === "refused" ? <Notice tone="error" title="This app could not save the file.">Try again, or open {APP_NAME} in Safari and download there.</Notice>
      : <p ref={line} tabIndex={-1} role="status" className="m-0 text-caption text-graphite outline-none">
        {step === "ready" ? `Your file is ready. Tap Save the file${isApplePhone() ? ", then Save to Files" : ""}.` : WORDS[step]}</p>}
    {!gone(step) && <Button ref={button} variant="primary" block onClick={() => { tapped.current = true; again(); }}>Save the file</Button>}
    {now.got?.missing && <Notice tone="attention" title="Some parts are missing from your file.">
      {`We could not read: ${now.got.missing}. The rest is in the file. Try again in a few minutes.`}</Notice>}
  </>;
}
