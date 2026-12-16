/**
 * The words for what the server refused (JADOS 05a). One place holds every `blocked` value and every
 * conflict code lib/training/sessions-client.ts can return, so none of them reaches a person as a code.
 */
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { detailsText, loadText, repsText } from "@/lib/training/figures";
import type { TrainingConflict } from "@/lib/training/local-entries";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";

type Message = { title: string; body: string };
/**
 * The way out of a blocked session: end the other one, discard this one (`discard`), or take what is
 * left of it off this phone (`remove`).
 */
export type BlockedMessage = Message & { way: "other" | "discard" | "remove" };

const BLOCKED: Record<string, BlockedMessage> = {
  active_session: { way: "other", title: "Waiting for another session to end",
    body: "Everything here is saved on this phone. It is sent once the session on your other device is finished or discarded." },
  unreadable: { way: "discard", title: "Your account holds a copy of this session that can't be read",
    body: "Changes made here stay on this phone and can't be sent. Note down what you need, then discard this session to start another one." },
  unreadable_ended: { way: "remove", title: "This session ended and can't be read",
    body: "Your account holds it in a form that can't be opened, so the changes on this phone can't be added. Note down what you need, then remove it from this phone." },
  session_not_found: { way: "remove", title: "This session is no longer in your account",
    body: "The changes on this phone have nowhere to go. Note down what you need, then remove it from this phone." },
  workout_taken: { way: "remove", title: "Another workout is in the place of this session",
    body: "Your account already holds a different workout there, so this one can't be added. Note down what you need, then remove it from this phone." },
  malformed: { way: "remove", title: "A session on this phone can't be read",
    body: "It was saved in a form this version of the app can't open. You can keep it and start a new session, or remove it from this phone." },
};

export type ConflictSource = "other_device" | "other_tab";

const sourcePhrase = (source: ConflictSource) =>
  source === "other_tab" ? "another tab on this device" : "your other device";

/** Any value a newer server sends still gets a plain sentence; removing it is refused unless it is safe. */
export function blockedMessage(code: string, source: ConflictSource = "other_device"): BlockedMessage {
  if (code === "active_session" && source === "other_tab") {
    return { way: "other", title: "Waiting for another session to end",
      body: "Everything here is saved on this phone. It is sent once the session in another tab on this device is finished or discarded." };
  }
  return BLOCKED[code] ?? { way: "discard", title: "This session can't be sent",
    body: "Everything is still saved on this phone. Try again later, or discard the session to start another one." };
}

const CONFLICTS: Record<string, string> = {
  stale: "Your other device changed the same thing first. Its version is kept.",
  session_closed: "The session had already ended or been discarded on your other device.",
  already_finished: "The session had already been finished. Correct the finished session if this still matters.",
  not_found: "That set was removed on your other device.",
  invalid: "Those figures don't fit this session. Check them and enter them again.",
  no_active_time: "The session would have no active time. Correct its start or end time.",
  too_long: "The session would be longer than a day. Finish it with the time it really ended.",
  session_full: "The session has no room for more changes.",
  workout_window: "The workout of this session was edited on its own, and the new time doesn't fit it.",
  workout_taken: "Another workout is in the place of this session, so it can't be finished. Discard it, or remove the other workout first.",
  unreadable_ended: "The session ended, and your account can't read it.",
  session_not_found: "The session is no longer in your account.",
  unsupported: "This version of the app doesn't know this change.",
  malformed: "This version of the app can't read it.",
};

/** What the person tried to do, so it can be done again: "Set 2 of Squat: 60 kg, 8 reps". */
function attempt(op: TrainingConflict["op"], { session, conflicts }: LocalTrainingSession, unit: DistanceUnit): string {
  const set = "setId" in op ? session.sets.find((s) => s.id === op.setId) : undefined;
  // The set itself may have been refused: then its name is in the change that was to add it.
  const exercise = "setId" in op ? set?.exercise
    ?? conflicts.flatMap((c) => (c.op.type === "set_add" && c.op.setId === op.setId ? [c.op.exercise] : []))[0] : undefined;
  const of = exercise === undefined ? "" : ` of ${exercise}`;
  const figures = (f: { load?: number | null; unit?: "kg" | "lb" | null; reps?: number | null } | undefined) => {
    const parts = [
      ...(f?.load == null ? [] : [loadText({ load: f.load, unit: f.unit ?? set?.unit ?? null, bodyweight: f.load < 0 })]),
      ...(f?.reps == null ? [] : [repsText(f.reps)])];
    return inBrackets(parts.join(", "));
  };
  const details = (d: Parameters<typeof detailsText>[0]) => inBrackets(detailsText(d, unit, session.tz));
  switch (op.type) {
    case "set_add": return `A new set${of}${figures(op.fields)}`;
    case "set_complete": return `A completed set${of}${figures(op.actual)}`;
    case "set_update": return `A correction to a set${of}${figures(op.patch)}`;
    case "set_remove": return `Removing a set${of}`;
    case "pause": return "A pause";
    case "resume": return "Resuming";
    case "finish": return op.details === undefined ? "Finishing the session" : `The details given at the finish${details(op.details)}`;
    case "discard": return "Discarding the session";
    case "rest_start": case "rest_clear": return "A change to the rest timer";
    case "details": return `A correction to the session's details${details(op.patch ?? {})}`;
    default: return "Something saved earlier";
  }
}

/** `held` is the session on this phone the change belongs to; a distance is told in `unit`. */
export function conflictMessage({ op, code }: TrainingConflict, held: LocalTrainingSession, unit: DistanceUnit,
  source: ConflictSource = "other_device"): Message {
  let body = CONFLICTS[code] ?? "Your account didn't accept it. What your account holds is kept.";
  if (source === "other_tab") {
    if (code === "stale") body = "Another tab on this device changed the same thing first. Its version is kept.";
    else if (code === "session_closed") body = "The session had already ended or been discarded in another tab on this device.";
    else if (code === "not_found") body = "That set was removed in another tab on this device.";
  }
  return { title: `Not saved to your account: ${lowerFirst(attempt(op, held, unit))}`, body };
}
const inBrackets = (figures: string) => (figures === "" ? "" : ` (${figures})`);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** A change this phone refused at once; nothing was stored. */
export function refusalMessage(code: string, source: ConflictSource = "other_device"): string {
  if (code === "active_session") return "Another session is in progress. Finish or discard it first.";
  if (code === "not_cleared") return "It is discarded in your account, but this phone could not remove its copy. Try again.";
  if (code === "not_found") return "That is no longer on this phone.";
  if (code === "no_active_time") return "This session has no active time yet. Resume it, or discard it.";
  if (code === "stale") {
    return source === "other_tab"
      ? `This changed in ${sourcePhrase(source)} while you were editing. Look at the new figures, then correct them again.`
      : "This changed on your other device while you were editing. Look at the new figures, then correct them again.";
  }
  return CONFLICTS[code] ?? "That didn't work. Nothing was changed.";
}
