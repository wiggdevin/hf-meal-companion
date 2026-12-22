// User-facing copy for every blocked status, conflict code, and local refusal from sessions-client.
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { detailsText, loadText, repsText } from "@/lib/training/figures";
import type { TrainingConflict } from "@/lib/training/local-entries";
import type { LocalTrainingSession } from "@/lib/training/sessions-client";

type Message = { title: string; body: string };
type BlockedMessage = Message & { way: "other" | "discard" | "remove" };
export type ConflictSource = "other_device" | "other_tab";

const BLOCKED: Record<string, BlockedMessage> = {
  active_session: { way: "other", title: "Waiting for another session to end", body: "Everything here is saved on this phone. It is sent once the session on your other device is finished or discarded." },
  unreadable: { way: "discard", title: "Your account holds a copy of this session that can't be read", body: "Changes made here stay on this phone and can't be sent. Note down what you need, then discard this session to start another one." },
  unreadable_ended: { way: "remove", title: "This session ended and can't be read", body: "Your account holds it in a form that can't be opened, so the changes on this phone can't be added. Note down what you need, then remove it from this phone." },
  session_not_found: { way: "remove", title: "This session is no longer in your account", body: "The changes on this phone have nowhere to go. Note down what you need, then remove it from this phone." },
  workout_taken: { way: "remove", title: "Another workout is in the place of this session", body: "Your account already holds a different workout there, so this one can't be added. Note down what you need, then remove it from this phone." },
  malformed: { way: "remove", title: "A session on this phone can't be read", body: "It was saved in a form this version of the app can't open. You can keep it and start a new session, or remove it from this phone." },
};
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
const OTHER_TAB_CONFLICTS: Record<string, string> = {
  stale: "Another tab on this device changed the same thing first. Its version is kept.",
  session_closed: "The session had already ended or been discarded in another tab on this device.",
  not_found: "That set was removed in another tab on this device.",
};
const REFUSALS: Record<string, string> = {
  paused: "The lift is paused. Resume it to record the set.",
  ended: "This lift has already ended, so nothing was changed. You can correct it in your finished workouts.",
  active_session: "Another session is in progress. Finish or discard it first.",
  not_cleared: "It is discarded in your account, but this phone could not remove its copy. Try again.",
  not_found: "That is no longer on this phone.",
  no_active_time: "This session has no active time yet. Resume it, or discard it.",
};
const inBrackets = (s: string) => (s === "" ? "" : ` (${s})`);
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function blockedMessage(code: string, source: ConflictSource = "other_device"): BlockedMessage {
  if (code === "active_session" && source === "other_tab") {
    return { way: "other", title: "Waiting for another session to end", body: "Everything here is saved on this phone. It is sent once the session in another tab on this device is finished or discarded." };
  }
  return BLOCKED[code] ?? { way: "discard", title: "This session can't be sent", body: "Everything is still saved on this phone. Try again later, or discard the session to start another one." };
}

function attempt(op: TrainingConflict["op"], { session, conflicts }: LocalTrainingSession, unit: DistanceUnit): string {
  const set = "setId" in op ? session.sets.find((s) => s.id === op.setId) : undefined;
  const exercise = "setId" in op ? set?.exercise ?? conflicts.flatMap((c) => (c.op.type === "set_add" && c.op.setId === op.setId ? [c.op.exercise] : []))[0] : undefined;
  const of = exercise === undefined ? "" : ` of ${exercise}`;
  const figures = (f?: { load?: number | null; unit?: "kg" | "lb" | null; reps?: number | null }) =>
    inBrackets([...(f?.load == null ? [] : [loadText({ load: f.load, unit: f.unit ?? set?.unit ?? null, bodyweight: f.load < 0 })]), ...(f?.reps == null ? [] : [repsText(f.reps)])].join(", "));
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

export function conflictMessage({ op, code }: TrainingConflict, held: LocalTrainingSession, unit: DistanceUnit, source: ConflictSource = "other_device"): Message {
  const body = (source === "other_tab" && OTHER_TAB_CONFLICTS[code]) || CONFLICTS[code] || "Your account didn't accept it. What your account holds is kept.";
  return { title: `Not saved to your account: ${lowerFirst(attempt(op, held, unit))}`, body };
}

export function refusalMessage(code: string, source: ConflictSource = "other_device"): string {
  if (code === "stale") {
    return `This changed ${source === "other_tab" ? "in another tab on this device" : "on your other device"} while you were editing. Look at the new figures, then correct them again.`;
  }
  return REFUSALS[code] ?? CONFLICTS[code] ?? "That didn't work. Nothing was changed.";
}
