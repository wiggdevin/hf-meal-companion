// Coach voice notes: what the phone and the server agree on (GET/POST /api/training/coach).
import { z } from "zod";
import { INVITE_TOKEN } from "@/lib/training/limits";
import { exerciseKey } from "@/lib/training/shared";

export const NOTE_SECONDS = 180;
/** The recorder stops itself at NOTE_SECONDS; a phone may write a little past it, so the server allows those few seconds more. */
export const NOTE_SECONDS_LIMIT = 185;
export const NOTE_BYTES = 6 * 1024 * 1024;
export const NOTE_ITEMS = 8;
export const NOTE_DAYS = 14;
export const NOTE_MIME = "audio/mp4";

const words = (max: number) => z.string().trim().min(1).max(max).refine((v) => !/[\0\p{Cs}]/u.test(v), "unsupported character");
const day = z.iso.date();
const id = z.uuid().transform((v) => v.toLowerCase());
export const noteItemSchema = z.object({
  name: words(120), at: z.number().int().min(0).max(NOTE_SECONDS_LIMIT).nullable(), cue: words(160).nullable(),
}).strict();
export type NoteItem = z.infer<typeof noteItemSchema>;
const itemsSchema = z.array(noteItemSchema).max(NOTE_ITEMS)
  .refine((v) => new Set(v.map((i) => exerciseKey(i.name))).size === v.length, "an exercise is listed twice");

const draftShape = {
  id, linkId: id.nullable(), day, title: words(80), words: words(1000).nullable(), items: itemsSchema,
};
export const coachActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), coachName: words(60), clientLabel: words(60) }).strict(),
  z.object({ action: z.literal("look"), token: z.string().regex(INVITE_TOKEN) }).strict(),
  z.object({ action: z.literal("accept"), token: z.string().regex(INVITE_TOKEN) }).strict(),
  z.object({ action: z.literal("end"), id }).strict(),
  z.object({ action: z.literal("sign"), id, bytes: z.number().int().min(1).max(NOTE_BYTES) }).strict(),
  z.object({ action: z.literal("post"), ...draftShape }).strict(),
  z.object({ action: z.literal("delete"), id }).strict(),
  z.object({ action: z.literal("audio"), id }).strict(),
  z.object({ action: z.literal("heard"), id }).strict(),
]);
export type CoachAction = z.infer<typeof coachActionSchema>;
export type NoteDraft = Omit<Extract<CoachAction, { action: "post" }>, "action">;

export const coachNoteSchema = z.object({
  /** The link it came or went through; null when a coach sent it to everyone. */
  id, linkId: id.nullable(), mine: z.boolean(), from: z.string(), to: z.string().nullable(), day, title: z.string(), seconds: z.number(),
  words: z.string().nullable(), items: z.array(noteItemSchema), createdAt: z.string(),
  /** For a listener: 1 once they played it. For the coach: how many people did. */
  heard: z.number().int(), listeners: z.number().int(),
  /** False when it is listed only so its coach can delete it: no sound is given out, and a recording already here is dropped. */
  playable: z.boolean(),
});
export type CoachNote = z.infer<typeof coachNoteSchema>;
export const coachFeedSchema = z.object({
  clients: z.array(z.object({ id, label: z.string(), active: z.boolean(), expiresAt: z.string() })),
  coaches: z.array(z.object({ id, name: z.string() })),
  notes: z.array(coachNoteSchema),
});
export type CoachFeed = z.infer<typeof coachFeedSchema>;

/** Where a chapter ends: the next exercise the coach moved on to, else the end of the note. */
export function chapterEnd(note: Pick<CoachNote, "items" | "seconds">, at: number): number {
  const later = note.items.flatMap((i) => (i.at !== null && i.at > at ? [i.at] : []));
  return later.length > 0 ? Math.min(...later) : note.seconds;
}
/** The parts of a note in the order they are heard: the opening, then each exercise from where the coach reached it. */
export function chapters(note: Pick<CoachNote, "items" | "seconds">): { name: string | null; from: number; to: number }[] {
  const said = note.items.flatMap((i) => (i.at !== null && i.at < note.seconds ? [{ name: i.name, from: i.at }] : []))
    .sort((a, b) => a.from - b.from).map((c) => ({ ...c, to: chapterEnd(note, c.from) })).filter((c) => c.to > c.from);
  const opening = said[0]?.from ?? note.seconds;
  return opening > 0 ? [{ name: null, from: 0, to: opening }, ...said] : said;
}
const FRESH_MS = 18 * 3_600_000;
/** A note is for today when it is dated today, or came in so recently that the two just live in different time zones. */
export const freshNote = (note: Pick<CoachNote, "day" | "createdAt">, today: string, now: number): boolean =>
  note.day === today || now - Date.parse(note.createdAt) < FRESH_MS;
/** What a coach said for today about this movement, newest note first. */
export function coachOn(notes: readonly CoachNote[], exercise: string, today: string, now: number): { note: CoachNote; item: NoteItem } | null {
  const key = exerciseKey(exercise);
  for (const note of notes) {
    if (note.mine || !freshNote(note, today, now)) continue;
    const item = note.items.find((i) => exerciseKey(i.name) === key && (i.at !== null || i.cue !== null));
    if (item) return { note, item };
  }
  return null;
}
export const clockText = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
/** Accepts the whole link or only its code, as someone would paste it. */
export function inviteToken(typed: string): string | null {
  const text = typed.trim();
  const code = /[?&]coach=([^&#\s]+)/.exec(text)?.[1] ?? text;
  return INVITE_TOKEN.test(code) ? code : null;
}
