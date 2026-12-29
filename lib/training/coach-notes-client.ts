// Client for coach links and voice notes (GET/POST /api/training/coach). Online only; every refusal comes back in words.
import { putSignedUpload } from "@/lib/capture/upload";
import { accountFetch, accountJson, assertCurrent, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import type { Budget } from "@/lib/fetch-with-deadline";
import { coachFeedSchema, NOTE_BYTES, NOTE_MIME, type CoachAction, type CoachFeed, type NoteDraft } from "@/lib/training/coach-notes";
import { downloadNoteAudio } from "@/lib/training/note-audio";

const ENDPOINT = "/api/training/coach";
export type CoachRefusal = { ok: false; code: string; message: string };
export type CoachAnswer<T> = { ok: true; value: T } | CoachRefusal;
const AGAIN = "That didn't work. Try again in a moment.";
const WORDS: Record<string, string> = {
  offline: "This needs a connection. Try again when you are online.",
  adult_required: "Voice coaching is for adults. Confirm your birth date in Community first.",
  invite_unusable: "This invite has expired or was already used. Ask your coach for a new one.",
  conflict: "You are already connected with this coach.",
  own_invite: "This is your own invite. Send it to the person you coach.",
  no_listener: "Nobody can hear this note yet. Your client has to accept your invite first.",
  too_many_links: "You have reached the limit of people and open invites. End one first.",
  too_many_notes: "You have sent today's limit of voice notes.",
  bad_day: "The date on this phone looks wrong. Check it, then send again.",
  not_uploaded: "The recording did not arrive. Send it again.",
  note_conflict: "This note could not be sent. Record it again.",
  already_sent: "An earlier version of this note was already sent. Record it again to send the change.",
  too_large: "That recording is too long. Record a shorter one.",
  unsupported_media: "That recording can't be played on a phone. Record it again.",
  not_found: "That voice note is no longer there.",
  rate_limited: "Too many tries just now. Wait a minute.",
};
const refuse = (code: string): CoachRefusal => ({ ok: false, code, message: WORDS[code] ?? AGAIN });

async function call<T>(h: AccountHandle, action: CoachAction | null, pick: (body: unknown) => T | null, signal?: AbortSignal,
  budget: Budget = "commit"): Promise<CoachAnswer<T>> {
  if (navigator.onLine === false) return refuse("offline");
  try {
    const res = await accountFetch(h, ENDPOINT, { cache: "no-store", signal,
      ...(action && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) }) }, { budget });
    const body = await accountJson<unknown>(h, res).catch((e: unknown) => { rethrowAccountChanged(e); return null; });
    if (!res.ok) return refuse(String((body as { error?: unknown } | null)?.error ?? "failed"));
    const value = pick(body);
    return value === null ? refuse("failed") : { ok: true, value };
  } catch (e) { rethrowAccountChanged(e); return refuse("failed"); }
}
const text = (body: unknown, key: string) => { const v = (body as Record<string, unknown> | null)?.[key]; return typeof v === "string" ? v : null; };
const done = (body: unknown): true | null => ((body as { ok?: unknown } | null)?.ok === true ? true : null);

export const readCoachFeed = (h: AccountHandle, signal?: AbortSignal) =>
  call<CoachFeed>(h, null, (b) => coachFeedSchema.safeParse(b).data ?? null, signal);
export const inviteClient = (h: AccountHandle, coachName: string, clientLabel: string) =>
  call(h, { action: "invite", coachName, clientLabel }, (b) => text(b, "token"));
export const lookAtInvite = (h: AccountHandle, token: string, signal?: AbortSignal) =>
  call(h, { action: "look", token }, (b) => { const coachName = text(b, "coachName");
    return coachName === null ? null : { coachName, accepted: (b as { accepted?: unknown }).accepted === true }; }, signal);
export const acceptInvite = (h: AccountHandle, token: string) => call(h, { action: "accept", token }, (b) => text(b, "coachName"));
export const endCoaching = (h: AccountHandle, id: string) => call(h, { action: "end", id }, done);
export const deleteNote = (h: AccountHandle, id: string) => call(h, { action: "delete", id }, done);
export const markHeard = (h: AccountHandle, id: string) => call(h, { action: "heard", id }, done);
export const inviteLink = (token: string) => `${window.location.origin}/train?coach=${token}`;

/** Upload, then post. Both steps are safe to repeat with the same note id, so "try again" never sends a note twice. */
export async function sendNote(h: AccountHandle, draft: NoteDraft, clip: Blob, signal?: AbortSignal): Promise<CoachAnswer<true>> {
  if (clip.size > NOTE_BYTES) return refuse("too_large");
  const signed = await call(h, { action: "sign", id: draft.id, bytes: clip.size },
    (b) => (b && typeof b === "object" && "uploadUrl" in b ? { url: text(b, "uploadUrl") } : null), signal);
  if (!signed.ok) return signed;
  if (signed.value.url !== null) {
    // The storage bucket accepts the plain type only, without the codec a recorder adds.
    const put = await putSignedUpload(signed.value.url, clip.type === NOTE_MIME ? clip : new Blob([clip], { type: NOTE_MIME }), fetch, signal);
    assertCurrent(h);
    if (put !== null) return refuse("not_uploaded");
  }
  // Not stopped by a closed sheet: the server would post it all the same, and this phone would still call it unsent.
  return call(h, { action: "post", ...draft }, done);
}
export async function fetchNoteAudio(h: AccountHandle, id: string): Promise<CoachAnswer<Blob>> {
  const link = await call(h, { action: "audio", id }, (b) => text(b, "audioUrl"));
  if (!link.ok) return link;
  try {
    const value = await downloadNoteAudio(link.value); assertCurrent(h);
    return value === null ? refuse("failed") : { ok: true, value };
  } catch (e) { rethrowAccountChanged(e); return refuse("failed"); }
}
