/** Files on their way out of the app: through the share menu of the phone, or as downloads. */
import { isApplePhone, onHomeScreen } from "@/lib/device/phone-kind";

/** What is known afterwards. `ready`: the menu did not open. `open`: it was open already. Neither the menu nor a download says where a file is now. */
export type Handed = "shared" | "downloaded" | "ready" | "closed" | "open" | "refused";
const URL_LIFE_MS = 60_000;

const nameOf = (e: unknown) => (typeof e === "object" && e !== null ? (e as { name?: unknown }).name : undefined);
/** They closed the share menu. */
export const isCancel = (e: unknown) => nameOf(e) === "AbortError";
const canShare = (file: File) => typeof navigator !== "undefined" && typeof navigator.share === "function" && navigator.canShare?.({ files: [file] }) === true;
/** False where there is no menu for this file. Rejects when the menu did not open or was closed. */
export async function shareFile(file: File, title?: string): Promise<boolean> {
  if (!canShare(file)) return false;
  await navigator.share({ files: [file], title }); return true;
}

const installed = () => onHomeScreen() || window.jadasNative?.isNativeIOS === true;
/** On an iPhone the menu is where a file is saved. Elsewhere it may have no such place, so there a second tap is a plain download. */
export const opensMenu = (file: File, again: boolean) => (isApplePhone() || (installed() && !again)) && canShare(file);

function download(file: File): void {
  const url = URL.createObjectURL(file), link = document.createElement("a");
  link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), URL_LIFE_MS); // The browser reads the file after the click, and a big one takes a while.
}
/** `again` is a tap made for this file alone. The first tap can be too old by the time that it is read. */
export async function handOver(file: File, again: boolean): Promise<Handed> {
  if (opensMenu(file, again)) {
    try { await shareFile(file); return "shared"; } catch (e) {
      if (isCancel(e)) return "closed";
      if (nameOf(e) === "InvalidStateError") return "open";
      if (nameOf(e) === "NotAllowedError" && isApplePhone() && !again) return "ready";
    }
  }
  if (isApplePhone() && installed()) return "refused"; // A link can save nothing there, and nothing would say so.
  download(file); return "downloaded";
}
