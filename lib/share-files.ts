/** Files on their way out of the app: through the share menu of the phone, or as downloads. */
import { isApplePhone, onHomeScreen } from "@/lib/device/phone-kind";

/** What is known afterwards. `ready`: the menu did not open. `open`: it was open already. Neither the menu nor a download says where a file is now. */
export type Handed = "shared" | "downloaded" | "ready" | "closed" | "open" | "refused";
const URL_LIFE_MS = 60_000, LINK_GAP_MS = 500;

const nameOf = (e: unknown) => (typeof e === "object" && e !== null ? (e as { name?: unknown }).name : undefined);
/** They closed the share menu. */
export const isCancel = (e: unknown) => nameOf(e) === "AbortError";
const canShare = (files: File[]) => typeof navigator !== "undefined" && typeof navigator.share === "function" && navigator.canShare?.({ files }) === true;
/** False where there is no menu for these files. Rejects when the menu did not open or was closed. */
export async function shareFiles(files: File[], title?: string): Promise<boolean> {
  if (!canShare(files)) return false;
  await navigator.share({ files, title }); return true;
}

const installed = () => onHomeScreen() || window.jadasNative?.isNativeIOS === true;
/** On an iPhone the menu is where a file is saved. Elsewhere it may have no such place, so there a second tap is a plain download. */
export const opensMenu = (files: File[], again: boolean) => (isApplePhone() || (installed() && !again)) && canShare(files);

function download(file: File): void {
  const url = URL.createObjectURL(file), link = document.createElement("a");
  link.href = url; link.download = file.name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), URL_LIFE_MS); // The browser reads the file after the click, and a big one takes a while.
}
/** `again` is a tap made for these files alone. The first tap can be too old by the time that they are read. */
export async function handOver(files: File[], again: boolean): Promise<Handed> {
  if (opensMenu(files, again)) {
    try { await shareFiles(files); return "shared"; } catch (e) {
      if (isCancel(e)) return "closed";
      if (nameOf(e) === "InvalidStateError") return "open";
      if (nameOf(e) === "NotAllowedError" && isApplePhone() && !again) return "ready";
    }
  }
  if (isApplePhone() && installed()) return "refused"; // A link can save nothing there, and nothing would say so.
  for (const [i, file] of files.entries()) {
    if (i > 0) await new Promise((done) => setTimeout(done, LINK_GAP_MS)); // Safari can drop one of two downloads made at once.
    download(file);
  }
  return "downloaded";
}
