"use client";

import { useRef, useState } from "react";
import ConfirmSheet from "@/components/ui/ConfirmSheet";
import Field from "@/components/ui/Field";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { HttpStatusError } from "@/lib/health/cached-read";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { localDateOf } from "@/lib/health/daily";
import { presetWorkout, workoutCreateSchema, workoutMinutes, type WorkoutCreate } from "@/lib/health/workouts";
import { logWorkout } from "@/lib/health/workouts-client";
import { todayIso } from "@/lib/settings/date";

type Props = {
  h: AccountHandle; today: string; tz: string; title: string; minutes: number;
  onCancel: () => void; onSaved: () => void;
};

const pending = "pending_routine_cardio";
function findRequest(h: AccountHandle, date: string, title: string): WorkoutCreate | null {
  try {
    const body = workoutCreateSchema.parse(JSON.parse(readAccountItem(h, pending) ?? "null"));
    return body.modality === "endurance" && body.title === title && localDateOf(body.end, body.tz) === date ? body : null;
  } catch { return null; }
}

/** Routine cardio includes walks and other activities without a distance or a pace. */
export default function CardioLog({ h, today, tz, title, minutes, onCancel, onSaved }: Props) {
  const [prior] = useState(() => findRequest(h, today, title));
  const [duration, setDuration] = useState(String(prior ? workoutMinutes(prior) : minutes));
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState("");
  const request = useRef<WorkoutCreate | null>(prior);
  const save = async () => {
    if (busy) return;
    if (!isCurrent(h)) return onCancel();
    const length = Number(duration);
    if (!/^\d+$/.test(duration) || length < 1 || length > 1440) return warn("Enter whole minutes from 1 to 1440.");
    // Reuse the request and timestamps if a connection failed after the server saved the session.
    const retry = request.current;
    const body = { ...presetWorkout("endurance", length, retry ? new Date(retry.end) : new Date(), tz,
      { requestId: retry?.requestId }), title };
    if (today !== todayIso() || localDateOf(body.start, tz) !== today) return warn("This session would start on another day. Check the minutes and date.");
    if (!writeAccountItem(h, pending, JSON.stringify(body))) return warn("Device storage is unavailable. Try again when you can save.");
    request.current = body;
    setBusy(true);
    try {
      const workout = await logWorkout(h, body);
      if (!isCurrent(h)) return;
      removeAccountItem(h, pending);
      if (workout.removed) {
        request.current = null;
        return warn("The earlier entry was removed. Save again only to log a new session.");
      }
      window.dispatchEvent(new Event(BODY_CHANGED_EVENT));
      onSaved();
    } catch (e) {
      if (isCurrent(h) && e instanceof HttpStatusError && e.status === 409) {
        window.dispatchEvent(new Event(BODY_CHANGED_EVENT));
        return warn("This entry already exists with different times. Check your workout history before logging again.");
      }
      warn("Couldn’t confirm the save. Check your connection and retry, or check your history.");
    } finally { setBusy(false); }
  };
  return <ConfirmSheet title={title} confirmLabel="Save cardio" busy={busy} onConfirm={() => void save()} onCancel={onCancel}>
    <p className="mt-0">{prior ? "Retry the previous entry at its original end time." : "Log a finished session ending now."} Today’s plan is {minutes} min.</p>
    <Field id="cardio-minutes" label="Minutes completed" inputMode="numeric" value={duration} disabled={busy} error={error}
      onChange={e => { setDuration(e.target.value); warn(""); }} />
  </ConfirmSheet>;
}
