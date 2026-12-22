// The recording itself, from a short-lived signed storage link. No app route is called here.
import { fetchWithDeadline } from "@/lib/fetch-with-deadline";
import { NOTE_MIME } from "@/lib/training/coach-notes";

/** The whole recording, so it plays without gaps in a gym with poor signal. Null when storage refuses. */
export async function downloadNoteAudio(signedUrl: string): Promise<Blob | null> {
  const res = await fetchWithDeadline("upload", signedUrl);
  return res.ok ? new Blob([await res.arrayBuffer()], { type: NOTE_MIME }) : null;
}
