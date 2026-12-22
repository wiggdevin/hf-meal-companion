/** Coach links and voice notes (`social.coach_*`, service role only). Every function takes the signed-in user's id and
 *  checks that the row is theirs, or reaches them through a live link; nothing here reads a client's own data. */
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mp4Seconds, validateAudio } from "@/lib/media/validate";
import { HttpError } from "@/lib/server/auth";
import { isMissingSchemaOrTable } from "@/lib/server/query-helpers";
import { NOTE_BYTES, NOTE_DAYS, NOTE_MIME, NOTE_SECONDS_LIMIT, type CoachFeed, type CoachNote, type NoteDraft,
  type NoteItem } from "@/lib/training/coach-notes";

export const COACH_NOTES_BUCKET = "coach-notes";
export const LISTEN_SECONDS = 60;
const DAY_MS = 86_400_000;
const INVITE_DAYS = 7;
const MAX_LINKS = 30;
const MAX_NOTES_A_DAY = 10;
const FEED_NOTES = 40;
const LINK_COLS = "id, coach_id, client_id, coach_name, client_label, expires_at, accepted_at";
const NOTE_COLS = "id, coach_id, link_id, day, title, seconds, words, items, created_at";
type LinkRow = { id: string; coach_id: string; client_id: string | null; coach_name: string; client_label: string;
  expires_at: string; accepted_at: string | null };
type NoteRow = { id: string; coach_id: string; link_id: string | null; day: string; title: string; seconds: number;
  words: string | null; items: NoteItem[]; created_at: string };
type DbError = { code?: string; message?: string };

export const noteObject = (coachId: string, noteId: string) => `${coachId}/${noteId}.m4a`;
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const iso = (ms: number) => new Date(ms).toISOString();
const notFound = (what = "That voice note is no longer there.") => new HttpError(404, "not_found", what);
const badInvite = () => new HttpError(404, "invite_unusable", "This invite has expired or was already used.");

function fail(what: string, error: DbError): never {
  if (isMissingSchemaOrTable(error)) throw new HttpError(503, "unavailable", "Coaching is not available yet.");
  if (error.code === "23505") throw new HttpError(409, "conflict", "You are already linked.");
  if (error.code === "23503") throw new HttpError(404, "not_found", "That is no longer there.");
  if (error.code === "42501") throw new HttpError(403, "forbidden", "Access denied.");
  if (error.code === "23514" || error.code === "22P02") throw new HttpError(400, "bad_request", "That does not match the expected shape.");
  throw new Error(`${what}: database error (${error.code || "unknown"})`);
}
const table = (admin: SupabaseClient, name: "coach_links" | "coach_notes" | "coach_note_plays") => admin.schema("social").from(name);

async function liveLinks(admin: SupabaseClient, userId: string, side: "coach_id" | "client_id"): Promise<LinkRow[]> {
  const { data, error } = await table(admin, "coach_links").select(LINK_COLS).eq(side, userId).is("ended_at", null)
    .order("created_at", { ascending: false }).limit(100);
  if (error) fail("coach_links list", error);
  return (data ?? []) as LinkRow[];
}
/** A listener hears a note sent to them, or to everyone, after they accepted. */
const reaches = (link: LinkRow, note: NoteRow) => link.accepted_at !== null && link.coach_id === note.coach_id
  && (note.link_id === null || note.link_id === link.id) && Date.parse(note.created_at) >= Date.parse(link.accepted_at);

async function recentNotes(admin: SupabaseClient, coachIds: string[], now: number): Promise<NoteRow[]> {
  if (coachIds.length === 0) return [];
  // One query per coach, so a busy coach never pushes another's note out of the list.
  const lists = await Promise.all(coachIds.map(async (coachId) => {
    const { data, error } = await table(admin, "coach_notes").select(NOTE_COLS).eq("coach_id", coachId).is("deleted_at", null)
      .gte("created_at", iso(now - NOTE_DAYS * DAY_MS)).order("created_at", { ascending: false }).limit(NOTE_DAYS * MAX_NOTES_A_DAY);
    if (error) fail("coach_notes list", error);
    return (data ?? []) as NoteRow[];
  }));
  return lists.flat().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export async function coachFeed(admin: SupabaseClient, userId: string, now = Date.now()): Promise<CoachFeed> {
  const [clients, coaches] = await Promise.all([liveLinks(admin, userId, "coach_id"), liveLinks(admin, userId, "client_id")]);
  if (clients.length === 0 && coaches.length === 0) return { clients: [], coaches: [], notes: [] };
  const coachIds = [...new Set(coaches.map((l) => l.coach_id))];
  const [sent, received] = await Promise.all([
    clients.length > 0 ? recentNotes(admin, [userId], now) : [], recentNotes(admin, coachIds, now)]);
  // A note to a link that has ended reaches nobody, so its coach no longer sees it either.
  const mine = sent.filter((n) => n.link_id === null || clients.some((l) => l.id === n.link_id)).slice(0, FEED_NOTES);
  const heardBy = received.filter((n) => coaches.some((l) => reaches(l, n))).slice(0, FEED_NOTES);
  const plays = await readPlays(admin, userId, mine.map((n) => n.id), heardBy.map((n) => n.id));
  const shape = (n: NoteRow, extra: Pick<CoachNote, "mine" | "from" | "to" | "heard" | "listeners">): CoachNote => ({
    id: n.id, day: n.day, title: n.title, seconds: n.seconds, words: n.words, items: n.items, createdAt: iso(Date.parse(n.created_at)), ...extra });
  return {
    clients: clients.map((l) => ({ id: l.id, label: l.client_label, active: l.client_id !== null, expiresAt: iso(Date.parse(l.expires_at)) })),
    coaches: coaches.map((l) => ({ id: l.id, name: l.coach_name })),
    notes: [
      ...mine.map((n) => {
        const to = clients.filter((l) => reaches(l, n)); const ids = new Set(to.map((l) => l.client_id));
        return shape(n, { mine: true, from: to[0]?.coach_name ?? "You", to: n.link_id === null ? null : to[0]?.client_label ?? null,
          listeners: to.length, heard: plays.filter((p) => p.note_id === n.id && ids.has(p.listener_id)).length });
      }),
      ...heardBy.map((n) => shape(n, { mine: false, from: coaches.find((l) => reaches(l, n))!.coach_name, to: null, listeners: 1,
        heard: plays.some((p) => p.note_id === n.id && p.listener_id === userId) ? 1 : 0 })),
    ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
  };
}
async function readPlays(admin: SupabaseClient, userId: string, mine: string[], received: string[]) {
  type Play = { note_id: string; listener_id: string };
  const read = async (ids: string[], own: boolean): Promise<Play[]> => {
    if (ids.length === 0) return [];
    let q = table(admin, "coach_note_plays").select("note_id, listener_id").in("note_id", ids);
    if (own) q = q.eq("listener_id", userId);
    const { data, error } = await q; if (error) fail("coach_note_plays list", error);
    return (data ?? []) as Play[];
  };
  return (await Promise.all([read(mine, false), read(received, true)])).flat();
}

export async function createInvite(admin: SupabaseClient, coachId: string, names: { coachName: string; clientLabel: string }, now = Date.now()) {
  const held = (await liveLinks(admin, coachId, "coach_id")).filter((l) => l.client_id !== null || Date.parse(l.expires_at) > now);
  if (held.length >= MAX_LINKS) throw new HttpError(409, "too_many_links", `You can have up to ${MAX_LINKS} people and open invites.`);
  const token = randomBytes(32).toString("base64url"); const expiresAt = iso(now + INVITE_DAYS * DAY_MS);
  const { data, error } = await table(admin, "coach_links").insert({ coach_id: coachId, coach_name: names.coachName,
    client_label: names.clientLabel, token_hash: hashOf(token), expires_at: expiresAt }).select("id").single();
  if (error) fail("coach_links invite", error);
  return { id: (data as { id: string }).id, token, expiresAt };
}
async function linkByToken(admin: SupabaseClient, token: string): Promise<LinkRow> {
  const { data, error } = await table(admin, "coach_links").select(LINK_COLS).eq("token_hash", hashOf(token)).is("ended_at", null).maybeSingle();
  if (error) fail("coach_links invite read", error);
  if (!data) throw badInvite();
  return data as LinkRow;
}
export async function lookAtInvite(admin: SupabaseClient, userId: string, token: string, now = Date.now()): Promise<{ coachName: string; accepted: boolean }> {
  const link = await linkByToken(admin, token);
  if (link.coach_id === userId) throw new HttpError(409, "own_invite", "This is your own invite. Send it to the person you coach.");
  if (link.client_id === userId) return { coachName: link.coach_name, accepted: true };
  if (link.client_id !== null || Date.parse(link.expires_at) <= now) throw badInvite();
  return { coachName: link.coach_name, accepted: false };
}
export async function acceptInvite(admin: SupabaseClient, userId: string, token: string, now = Date.now()): Promise<{ coachName: string }> {
  const seen = await lookAtInvite(admin, userId, token, now);
  if (seen.accepted) return { coachName: seen.coachName };
  // One conditional write: of two people opening the same link at once, one gets it.
  const { data, error } = await table(admin, "coach_links").update({ client_id: userId, accepted_at: iso(now) })
    .eq("token_hash", hashOf(token)).is("client_id", null).is("ended_at", null).gt("expires_at", iso(now)).neq("coach_id", userId)
    .select("coach_name").maybeSingle();
  if (error) fail("coach_links accept", error);
  if (data) return { coachName: (data as { coach_name: string }).coach_name };
  const after = await lookAtInvite(admin, userId, token, now);
  if (!after.accepted) throw badInvite();
  return { coachName: after.coachName };
}
/** Either side may end it, and ending it twice is fine. */
export async function endLink(admin: SupabaseClient, userId: string, id: string, now = Date.now()): Promise<void> {
  const end = async (side: "coach_id" | "client_id") => {
    const { error } = await table(admin, "coach_links").update({ ended_at: iso(now) }).eq("id", id).eq(side, userId).is("ended_at", null);
    if (error) fail("coach_links end", error);
  };
  await end("coach_id"); await end("client_id");
}

async function ownNote(admin: SupabaseClient, coachId: string, id: string): Promise<{ deleted_at: string | null } | null> {
  const { data, error } = await table(admin, "coach_notes").select("coach_id, deleted_at").eq("id", id).maybeSingle();
  if (error) fail("coach_notes read", error);
  if (data && (data as { coach_id: string }).coach_id !== coachId) throw new HttpError(409, "note_conflict", "Record this note again.");
  return data as { deleted_at: string | null } | null;
}
async function assertListeners(admin: SupabaseClient, coachId: string, linkId: string | null | undefined): Promise<void> {
  const active = (await liveLinks(admin, coachId, "coach_id")).filter((l) => l.client_id !== null);
  if (linkId ? !active.some((l) => l.id === linkId) : active.length === 0) {
    throw new HttpError(409, "no_listener", "Nobody can hear this note yet. Your client has to accept your invite first.");
  }
}
export async function signNote(admin: SupabaseClient, coachId: string, id: string): Promise<{ uploadUrl: string | null }> {
  // Already posted: the phone only missed the answer, so it goes straight on to posting, which is safe to repeat.
  if (await ownNote(admin, coachId, id)) return { uploadUrl: null };
  await assertListeners(admin, coachId, undefined);
  const { data, error } = await admin.storage.from(COACH_NOTES_BUCKET).createSignedUploadUrl(noteObject(coachId, id), { upsert: true });
  if (error || !data) throw new HttpError(503, "storage_unavailable", "Could not prepare the upload. Try again.", { cause: error });
  return { uploadUrl: data.signedUrl };
}
export async function postNote(admin: SupabaseClient, coachId: string, draft: NoteDraft, now = Date.now()): Promise<void> {
  const existing = await ownNote(admin, coachId, draft.id);
  if (existing?.deleted_at) throw notFound(); if (existing) return;
  if (Math.abs(Date.parse(`${draft.day}T00:00:00Z`) - Date.parse(`${iso(now).slice(0, 10)}T00:00:00Z`)) > DAY_MS) {
    throw new HttpError(400, "bad_day", "Check the date on this phone.");
  }
  await assertListeners(admin, coachId, draft.linkId);
  const { count, error: countError } = await table(admin, "coach_notes").select("id", { count: "exact", head: true })
    .eq("coach_id", coachId).gte("created_at", iso(now - DAY_MS));
  if (countError) fail("coach_notes count", countError);
  if ((count ?? 0) >= MAX_NOTES_A_DAY) throw new HttpError(429, "too_many_notes", `You can send up to ${MAX_NOTES_A_DAY} notes a day.`);
  const seconds = await checkedSeconds(admin, noteObject(coachId, draft.id), draft.seconds);
  const items = draft.items.map((i) => ({ ...i, at: i.at !== null && i.at < seconds ? i.at : null }));
  const { error } = await table(admin, "coach_notes").insert({ id: draft.id, coach_id: coachId, link_id: draft.linkId, day: draft.day,
    title: draft.title, seconds, words: draft.words, items, created_at: iso(now) });
  if (!error) return;
  if (error.code !== "23505") fail("coach_notes post", error);
  if (!(await ownNote(admin, coachId, draft.id))) throw new HttpError(409, "note_conflict", "Record this note again.");
}
/** The stored recording, not the phone, says how long it is. Some browsers write no length; then the phone's own count is used. */
async function checkedSeconds(admin: SupabaseClient, path: string, said: number): Promise<number> {
  const { data, error } = await admin.storage.from(COACH_NOTES_BUCKET).download(path);
  if (error || !data) throw new HttpError(409, "not_uploaded", "The recording did not arrive. Try again.");
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (bytes.length > NOTE_BYTES) throw new HttpError(413, "too_large", "That recording is too long.");
  const audio = validateAudio(bytes, NOTE_MIME, NOTE_SECONDS_LIMIT);
  if (!audio.ok) throw audio.kind === "duration" ? new HttpError(413, "too_large", "That recording is too long.")
    : new HttpError(415, "unsupported_media", "That recording can't be played. Record it again.");
  const written = mp4Seconds(bytes) ?? 0;
  return Math.max(1, Math.ceil(written > 0 ? written : Math.min(NOTE_SECONDS_LIMIT, said)));
}
export async function deleteNote(admin: SupabaseClient, coachId: string, id: string, now = Date.now()): Promise<void> {
  const { data, error } = await table(admin, "coach_notes").update({ deleted_at: iso(now) }).eq("id", id).eq("coach_id", coachId)
    .is("deleted_at", null).select("id").maybeSingle();
  if (error) fail("coach_notes delete", error);
  if (!data) return;
  const gone = await admin.storage.from(COACH_NOTES_BUCKET).remove([noteObject(coachId, id)]);
  if (gone.error) console.error("coach note audio delete failed; the sweep retries", { id });
}

async function hearable(admin: SupabaseClient, userId: string, id: string, now: number): Promise<NoteRow> {
  const { data, error } = await table(admin, "coach_notes").select(NOTE_COLS).eq("id", id).is("deleted_at", null)
    .gte("created_at", iso(now - NOTE_DAYS * DAY_MS)).maybeSingle();
  if (error) fail("coach_notes read", error);
  const note = data as NoteRow | null;
  if (!note) throw notFound();
  if (note.coach_id !== userId && !(await liveLinks(admin, userId, "client_id")).some((l) => reaches(l, note))) throw notFound();
  return note;
}
export async function listenTo(admin: SupabaseClient, userId: string, id: string, now = Date.now()): Promise<{ audioUrl: string }> {
  const note = await hearable(admin, userId, id, now);
  const { data, error } = await admin.storage.from(COACH_NOTES_BUCKET).createSignedUrl(noteObject(note.coach_id, note.id), LISTEN_SECONDS);
  if (error || !data) throw notFound();
  return { audioUrl: data.signedUrl };
}
export async function markHeard(admin: SupabaseClient, userId: string, id: string, now = Date.now()): Promise<void> {
  const note = await hearable(admin, userId, id, now);
  if (note.coach_id === userId) return;
  const { error } = await table(admin, "coach_note_plays")
    .upsert({ note_id: id, listener_id: userId, heard_at: iso(now) }, { onConflict: "note_id,listener_id", ignoreDuplicates: true });
  if (error) fail("coach_note_plays save", error);
}

const SWEEP_ROWS = 200;
/** Daily: removes notes past their two weeks or deleted by their coach, audio first, then recordings that were never posted. */
export async function sweepCoachNotes(admin: SupabaseClient, deadline: number, now = Date.now()): Promise<{ swept: number; complete: boolean }> {
  let swept = 0;
  const bucket = admin.storage.from(COACH_NOTES_BUCKET);
  const removeAll = async (paths: string[]) => {
    if (paths.length === 0) return;
    const { error } = await bucket.remove(paths);
    if (error) throw new Error(`coach note sweep: ${error.message}`);
    swept += paths.length;
  };
  const done = async (which: "deleted" | "old") => {
    for (;;) {
      if (Date.now() >= deadline) return false;
      const base = table(admin, "coach_notes").select("id, coach_id");
      const { data, error } = await (which === "deleted" ? base.lt("deleted_at", iso(now - DAY_MS))
        : base.lt("created_at", iso(now - (NOTE_DAYS + 1) * DAY_MS))).order("id").limit(SWEEP_ROWS);
      if (error) { if (isMissingSchemaOrTable(error)) return true; fail("coach note sweep", error); }
      const rows = (data ?? []) as { id: string; coach_id: string }[];
      if (rows.length === 0) return true;
      await removeAll(rows.map((r) => noteObject(r.coach_id, r.id)));
      const gone = await table(admin, "coach_notes").delete().in("id", rows.map((r) => r.id));
      if (gone.error) fail("coach note sweep", gone.error);
    }
  };
  if (!(await done("deleted")) || !(await done("old"))) return { swept, complete: false };
  const list = async (prefix: string) => {
    const all: { id: string | null; name: string; created_at: string | null }[] = [];
    for (let offset = 0; ; offset += 1000) {
      if (Date.now() >= deadline) return null;
      const { data, error } = await bucket.list(prefix, { limit: 1000, offset });
      if (error) { if (/bucket not found/i.test(error.message)) return []; throw new Error(`coach note sweep: ${error.message}`); }
      all.push(...data); if (data.length < 1000) return all;
    }
  };
  const folders = await list(""); if (folders === null) return { swept, complete: false };
  for (const { name: coachId, id: isFile } of folders) {
    if (isFile !== null && isFile !== undefined) continue;
    const files = await list(coachId); if (files === null) return { swept, complete: false };
    const old = files.filter((f) => f.created_at !== null && Date.parse(f.created_at) < now - DAY_MS && /^[0-9a-f-]{36}\.m4a$/.test(f.name));
    for (let i = 0; i < old.length; i += 100) {
      const part = old.slice(i, i + 100);
      const { data, error } = await table(admin, "coach_notes").select("id").eq("coach_id", coachId).in("id", part.map((f) => f.name.slice(0, 36)));
      if (error) fail("coach note sweep", error);
      const kept = new Set((data as { id: string }[]).map((r) => r.id));
      await removeAll(part.filter((f) => !kept.has(f.name.slice(0, 36))).map((f) => `${coachId}/${f.name}`));
    }
  }
  return { swept, complete: true };
}
