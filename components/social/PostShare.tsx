"use client";
/** Opens the share menu of the phone with the photo and the caption, for Instagram or any other app. */
import { useRef, useState } from "react";
import { pictureOf, type PickedPhoto } from "@/components/social/post-draft";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";

const nameOf = (cause: unknown) => (cause as { name?: unknown } | null)?.name;
const takesPhotos = () => navigator.canShare?.({ files: [new File(["photo"], "photo.jpg", { type: "image/jpeg" })] }) === true;

/** `photo` is a string when it is the published one. `onBusy` lets the card hold still while the photo loads, so that what goes out is what they see. */
export default function PostShare({ account, caption, photo, primary = false, disabled = false, onBusy }: {
  account: AccountHandle; caption: string; photo: PickedPhoto | string; primary?: boolean; disabled?: boolean; onBusy?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ text: string; failed?: true } | null>(null), [copyFailed, setCopyFailed] = useState(false);
  const claimed = useRef(false), ready = useRef<{ photo: typeof photo; file: File } | null>(null), words = caption.trim();
  const canCopy = typeof navigator.clipboard?.writeText === "function", hasMenu = typeof navigator.share === "function";
  const [canPhoto] = useState(takesPhotos), sent = canPhoto ? photo : null;

  async function share() {
    assertCurrent(account);
    if (!hasMenu) return setSaid(await copy() ? { text: "The caption is copied." } : { text: "Could not copy the caption.", failed: true });
    if (sent) void copy().then((copied) => setCopyFailed(!copied)); // At once, while the tap still counts for the browser.
    const wasReady = ready.current?.photo === sent;
    if (sent && !wasReady) {
      const picture = await pictureOf(sent), type = picture.type || "image/jpeg";
      ready.current = { photo: sent, file: new File([picture], `photo.${type.split("/")[1].replace("jpeg", "jpg")}`, { type }) };
    }
    assertCurrent(account); // Another person can sign in on this phone while the photo loads.
    // Not waited for: on some phones the answer never comes when the menu is closed.
    navigator.share(sent && ready.current ? { files: [ready.current.file], text: words } : { text: words }).catch((cause: unknown) => {
      if (nameOf(cause) === "AbortError") return; // They closed the menu.
      if (nameOf(cause) === "InvalidStateError") return setSaid({ text: "The share menu is open already. If you do not see it, close this app and open it again." });
      // The photo took longer than the browser lets a tap count.
      setSaid(nameOf(cause) === "NotAllowedError" && sent && !wasReady ? { text: "Your photo is ready. Tap Share again." }
        : { text: "Could not open the share menu. Try again.", failed: true });
    });
  }
  const copy = () => canCopy ? navigator.clipboard.writeText(words).then(() => true, () => false) : Promise.resolve(false);
  const working = (now: boolean) => { claimed.current = now; setBusy(now); onBusy?.(now); };
  async function tap() {
    if (claimed.current) return;
    working(true); setSaid(null);
    try { await share(); } catch (cause) { setSaid({ text: cause instanceof Error ? cause.message : "Could not share the post.", failed: true }); }
    finally { working(false); }
  }
  const hint = !hasMenu || !photo ? null : !canPhoto ? "This browser shares only the words, not the photo."
    : `Some apps take only the photo. ${canCopy && !copyFailed ? "The caption is copied too, so you can paste it." : "Copy the caption yourself before you share."}`;

  return <>
    <Button variant={primary ? "primary" : "secondary"} block disabled={disabled || !words} status={busy ? "pending" : "idle"} onClick={() => void tap()}>
      {!hasMenu ? "Copy the caption" : primary ? "Share" : "Share in another app"}</Button>
    {hint && <p className="m-0 text-tiny text-muted">{hint}</p>}
    {said && (said.failed ? <Notice tone="error" title={said.text} /> : <p role="status" className="m-0 text-caption text-graphite">{said.text}</p>)}
  </>;
}
