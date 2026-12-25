"use client";
/** Opens the share menu of the phone with the photo and the caption, for Instagram or any other app. */
import { useRef, useState } from "react";
import { pictureOf, type PickedPhoto } from "@/components/social/post-draft";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";

const nameOf = (cause: unknown) => (cause as { name?: unknown } | null)?.name;

export default function PostShare({ account, caption, photo, primary = false, disabled = false }: {
  account: AccountHandle; caption: string; photo: PickedPhoto; primary?: boolean; disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ text: string; failed?: true } | null>(null);
  const claimed = useRef(false), ready = useRef<{ photo: PickedPhoto; file: File } | null>(null), words = caption.trim();
  const canCopy = typeof navigator.clipboard?.writeText === "function", hasMenu = typeof navigator.share === "function";

  async function share() {
    assertCurrent(account);
    // Copied at once, while the tap still counts for the browser.
    const copied = canCopy ? navigator.clipboard.writeText(words).then(() => true, () => false) : Promise.resolve(false);
    if (!hasMenu) return setSaid(await copied ? { text: "The caption is copied." } : { text: "Could not copy the caption.", failed: true });
    const wasReady = ready.current?.photo === photo;
    if (photo && !wasReady) {
      const picture = await pictureOf(photo), type = picture.type || "image/jpeg";
      ready.current = { photo, file: new File([picture], `photo.${type.split("/")[1].replace("jpeg", "jpg")}`, { type }) };
    }
    assertCurrent(account); // Another person can sign in on this phone while the photo loads.
    const files = photo && ready.current ? [ready.current.file] : [], takesPhoto = !files.length || navigator.canShare?.({ files }) === true;
    // Not waited for: on some phones the answer never comes when the menu is closed.
    navigator.share(files.length && takesPhoto ? { files, text: words } : { text: words }).then(
      () => { if (!takesPhoto) setSaid({ text: "This browser shares only the words, not the photo." }); },
      (cause: unknown) => {
        if (nameOf(cause) === "AbortError" || nameOf(cause) === "InvalidStateError") return; // They closed the menu, or it is open already.
        // The photo took longer than the browser lets a tap count.
        setSaid(nameOf(cause) === "NotAllowedError" && files.length && !wasReady ? { text: "Your photo is ready. Tap Share again." }
          : { text: "Could not open the share menu. Try again.", failed: true });
      });
  }
  async function tap() {
    if (claimed.current) return;
    claimed.current = true; setBusy(true); setSaid(null);
    try { await share(); } catch (cause) { setSaid({ text: cause instanceof Error ? cause.message : "Could not share the post.", failed: true }); }
    finally { claimed.current = false; setBusy(false); }
  }

  return <>
    <Button variant={primary ? "primary" : "secondary"} block disabled={disabled || !words} status={busy ? "pending" : "idle"} onClick={() => void tap()}>
      {!hasMenu ? "Copy the caption" : primary ? "Share" : "Share in another app"}</Button>
    {hasMenu && canCopy && photo && <p className="m-0 text-tiny text-muted">Some apps take only the photo. The caption is copied too, so you can paste it.</p>}
    {said && (said.failed ? <Notice tone="error" title={said.text} /> : <p role="status" className="m-0 text-caption text-graphite">{said.text}</p>)}
  </>;
}
