/** Hands a calendar file to the phone: through its share menu, or as a download where there is none. */
import { icsBlob, icsDataUri } from "@/lib/ics";

/** They closed the share menu. */
export const isCancel = (e: unknown) => typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
export async function shareOrDownloadCalendar(ics: string, name: string, title: string): Promise<"shared" | "downloaded"> {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      const file = new File([icsBlob(ics)], name, { type: "text/calendar" });
      if (typeof navigator.canShare !== "function" || navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title }); return "shared";
      }
    }
  } catch (e) { if (isCancel(e)) throw e; }
  window.location.href = icsDataUri(ics); return "downloaded";
}
