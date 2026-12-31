"use client";
/** The note of a logged entry or of a planned meal, written as the Note fields on Today write it. */
import type { CoachAction } from "@/lib/coach/actions";
import { NOTE_MAX } from "@/lib/coach/actions/note-meal";
import type { AlreadyDone, ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { readPlannedDay } from "@/lib/coach/shown-day-client";
import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { saveExtraNote } from "@/lib/log-note-client";
import { findCard } from "@/lib/log/card-find";
import { logsOf } from "@/lib/log/logs-of";
import { canonicalNote } from "@/lib/log/note-text";
import { SLOT_LABELS } from "@/lib/meals";
import { saveSlotNote } from "@/lib/plan-day-client";
import { isLoggedShell } from "@/lib/plan/eaten-estimate";
import { getDay, loadStore } from "@/lib/store";

type Action = Extract<CoachAction, { kind: "note_meal" }>;
type Token = Extract<UndoToken, { kind: "note_meal" }>;
type Place = Token["at"];
const SHOWN = 160, WHERE = "You see it on Today, under Details of that meal.";
const quoted = (text: string) => `“${text.length > SHOWN ? `${text.slice(0, SHOWN - 1).trimEnd()}…` : text}”`;
class Moved extends Error { constructor() { super("The note changed just now, so I left it alone. Look at it and ask me again."); } }

/** The note that is there now, or null when the entry is not on this phone. */
function noteAt(at: Place): string | null {
  if ("slot" in at) return getDay(at.date)?.notes?.[at.slot] ?? "";
  const found = findCard(loadStore().days, at.entryId);
  return found && (found.card.note ?? "");
}
/** Writes the note, unless it is not `was` any more: Today or another phone can have changed it. */
async function write(at: Place, was: string, text: string, account: AccountHandle): Promise<void> {
  const still = (now: string | null | undefined) => { if ((now ?? "") !== was) throw new Moved(); };
  if ("slot" in at) { await saveSlotNote(at.date, at.slot, text, { account, guard: (day) => still(day?.notes?.[at.slot]) }); return; }
  await saveExtraNote(findCard(loadStore().days, at.entryId)?.date ?? at.date, at.entryId, text, { account, guard: still });
}

/** A meal that a log took the place of shows that log on Today, so the note goes there. `details`: its card on Today has Details, and the note is there. */
async function placeOf({ at }: Action, account: AccountHandle): Promise<{ at: Place; details?: boolean } | string> {
  if ("entryId" in at) { const found = findCard(loadStore().days, at.entryId); return found ? { at: { entryId: at.entryId, date: found.date } } : "That entry is not on this phone."; }
  const { date, slot } = at, name = SLOT_LABELS[slot];
  if (isLoggedShell(getDay(date)?.itemOverrides?.[slot])) {
    const logs = await logsOf(account, date, slot);
    if (logs.length > 1) return `Your log has ${logs.map((l) => l.name).join(" and ")} for ${name}. Tell me which one the note is for.`;
    if (logs.length) return { at: { entryId: logs[0].id, date } };
  }
  const planned = await readPlannedDay(account, date).catch(() => null);
  assertCurrent(account);
  if (!planned) return `I could not read your plan just now, so I left ${name} as it is. Try again.`;
  const shown = planned.day.slots.find((s) => s.slot === slot);
  return shown ? { at: { date, slot }, details: shown.meal !== null } : `That day has no ${name}, so I wrote no note.`;
}

/** The note without this part of it, or null when it does not have that. A part is a few of its lines, or words inside one line. */
function without(was: string, text: string): string | null {
  const lines = was.split("\n"), some = text.split("\n").map((l) => l.trim().toLowerCase()), is = (l: string) => some.includes(l.trim().toLowerCase());
  if (some.every((s) => lines.some((l) => l.trim().toLowerCase() === s))) return canonicalNote(lines.filter((l) => !is(l)).join("\n"));
  // "salt" is no part of "too salty".
  const words = some.length > 1 ? "" : some[0].replace(/[.,;!]+$/, ""), at = words ? was.toLowerCase().indexOf(words) : -1, end = at + words.length;
  if (at < 0 || /[\p{L}\p{N}]/u.test(`${was[at - 1] ?? ""}${was[end] ?? ""}`)) return null;
  return `${was.slice(0, at)}${was.slice(end)}`.split("\n").map((l) => l.replace(/\s{2,}/g, " ").replace(/^[\s,;.]+|[\s,;]+$/g, "")).filter(Boolean).join("\n");
}

export async function applyNote(action: Action, account: AccountHandle): Promise<ApplyResult | AlreadyDone> {
  const { how, note = "" } = action, place = await placeOf(action, account);
  if (typeof place === "string") return { status: "failed", reason: place };
  const { at } = place, was = noteAt(at) ?? "", text = canonicalNote(note), where = place.details ? [WHERE] : [];
  const part = how === "remove" && text ? without(was, text) : "";
  if (part === null && was) return { status: "failed", reason: `I did not find that in the note, so I changed nothing. It says: ${quoted(was)}` };
  // The note of an earlier try can be there, with its answer lost.
  const next = how === "remove" ? part ?? "" : how === "replace" || !was ? text : `\n${was}\n`.includes(`\n${text}\n`) ? was : `${was}\n${text}`;
  if (next === was) return { status: "applied", notices: [was ? `The note says that already: ${quoted(was)}` : "There was no note."] };
  if (next.length > NOTE_MAX) return { status: "failed", reason: "The note is too long with that, so nothing changed. Tell me what to leave out." };
  await write(at, was, next, account);
  return { status: "applied", token: { kind: "note_meal", at, was, wrote: next },
    notices: next ? [`The note says: ${quoted(next)}`, ...(how !== "add" && was ? [`Before: ${quoted(was)}`] : []), ...where] : [...(part === "" && text ? ["There is no note now."] : []), `It said: ${quoted(was)}`] };
}

export async function undoNote({ at, was, wrote }: Token, account: AccountHandle): Promise<UndoOutcome> {
  const now = noteAt(at);
  if (now === null) throw new Error("That entry is not on this phone any more.");
  if (now === was) return { already: true };
  if (now !== wrote) throw new Error("The note changed since, so Undo left it alone.");
  await write(at, wrote, was, account);
}
