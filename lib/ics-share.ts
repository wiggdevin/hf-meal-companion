/** Hands a calendar file to the phone: through its share menu, or as a download where there is none. */
import { icsBlob, icsDataUri } from "@/lib/ics";
import { isCancel, shareFiles } from "@/lib/share-files";

export { isCancel };
export async function shareOrDownloadCalendar(ics: string, name: string, title: string): Promise<"shared" | "downloaded"> {
  try { if (await shareFiles([new File([icsBlob(ics)], name, { type: "text/calendar" })], title)) return "shared"; }
  catch (e) { if (isCancel(e)) throw e; }
  window.location.href = icsDataUri(ics); return "downloaded";
}
