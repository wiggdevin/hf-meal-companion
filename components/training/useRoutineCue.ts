"use client";
import { useEffect, useState } from "react";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { programOver } from "@/lib/training/active-program";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { routineCue, type RoutineDay } from "@/lib/training/routine-day";
import { finishedSessions } from "@/lib/training/trained";
import { useTrainingPause, pauseNotice } from "@/lib/health-week/training-pause";
import { useOnline } from "@/lib/use-online";
import type { TrainingView } from "./store";

type Read = { key: string; data: RoutineDay | null; status: "checking" | "failed" | "ready" };

/** AccountTraining is keyed by sign-in. Refresh on return and while training. An old response cannot cross midnight or a plan edit. */
export function useRoutineCue(h: AccountHandle, program: ProgramDoc | null, today: string, view: TrainingView) {
  const online = useOnline();
  const paused = useTrainingPause(h, today);
  const key = program?.sourceTitle === "Imported routine" && program.schedule.start <= today && !programOver(program, today)
    ? JSON.stringify([h.epoch, today, program]) : "";
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    if (!key) return;
    let pass = 0;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const id = ++pass;
      const publish = (data: RoutineDay | null, status: Read["status"]) => {
        if (pass !== id || !isCurrent(h)) return;
        setRead((prev) => {
          // Keep the safer restriction until a fresh response changes it, never a cached load target.
          const last = prev?.key === key ? prev.data : null;
          return { key, status, data: status !== "ready" && last && (last.mode !== "usual" || last.recovery !== "normal") ? last : data };
        });
      };
      try {
        await Promise.resolve();
        publish(null, online ? "checking" : "failed");
        if (!online) return;
        const pending = import("@/lib/training/read-routine-day").then(({ readRoutineDay }) =>
          pass === id && isCurrent(h) ? readRoutineDay(h, today) : null);
        const data = await withinBudget<RoutineDay | null | undefined>(pending, "prefs", undefined);
        publish(data ?? null, data === undefined ? "failed" : "ready");
      } catch { publish(null, "failed"); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 300000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      pass++;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key, h, today, online]);
  if (paused) return { cue: { mode: "rest" as const, date: today, summary: pauseNotice, targets: [] }, notice: pauseNotice, checking: false };
  if (!key || !program) return { cue: null, notice: null, checking: false };
  const current = read?.key === key ? read : null;
  const history = online && current?.status === "ready" && view.reached && !view.unreadable && view.sessions &&
    !view.sessions.some(({ sync, session }) => sync === "conflict" || (sync !== "synced" && session.status === "finished"))
    ? finishedSessions(view.sessions, view.recent) : null;
  const cue = current?.data ? routineCue(program, today, current.data, history) : null;
  const notice = cue?.summary ?? (!online || current?.status === "failed" ? "Today’s adjustments are unavailable. Check your routine and avoid increases."
    : !current || current.status === "checking" ? "Checking today’s routine…" : !current.data ? "No saved routine to compare. Use the printed targets only."
    : current.data.day?.kind === "lift" ? "Your plan differs from the saved routine. Check today’s exercises before increasing weight." : null);
  return { cue, notice, checking: online && (!current || current.status === "checking") };
}
