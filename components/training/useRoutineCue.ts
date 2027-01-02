"use client";
import { useEffect, useMemo, useState } from "react";
import { isCurrent, type AccountHandle } from "@/lib/device/account";
import { withinBudget } from "@/lib/fetch-with-deadline";
import { programOver } from "@/lib/training/active-program";
import type { ProgramDoc } from "@/lib/training/program-builder";
import { routineCue, type RoutineCue, type RoutineDay } from "@/lib/training/routine-day";
import { finishedSessions } from "@/lib/training/trained";
import { useTrainingPause, pauseNotice } from "@/lib/health-week/training-pause";
import { useOnline } from "@/lib/use-online";
import type { TrainingView } from "./store";

type Read = { key: string; data: RoutineDay | null; status: "checking" | "failed" | "ready" };

/** AccountTraining is keyed by sign-in. Refresh on return and while training. An old response cannot cross midnight or a plan edit. */
export function useRoutineCue(h: AccountHandle, program: ProgramDoc | null, today: string, view: TrainingView): {
  cue: RoutineCue | null; notice: string | null; checking: boolean; read?:RoutineDay|null;
} {
  const online = useOnline();
  const paused = useTrainingPause(h, today);
  const active = useMemo(() => program && program.schedule.start <= today && !programOver(program, today) ? program : null, [program,today]);
  const key = useMemo(() => JSON.stringify([h.epoch, today, active]), [h.epoch,today,active]);
  const [read, setRead] = useState<Read | null>(null);
  useEffect(() => {
    let pass = 0;
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      const id = ++pass;
      const publish = (data: RoutineDay | null, status: Read["status"]) => {
        if (pass !== id || !isCurrent(h)) return;
        setRead((prev) => {
          // Keep the safer restriction until a fresh response changes it, never a cached load target.
          const last = prev?.key === key ? prev.data : null;
          if (status !== "ready" && last && (last.mode !== "usual" || last.recovery !== "normal" || last.changes.size)) {
            return { key, status, data: {...last, unavailable:true,
              summary:last.recovery==="normal"?"Waiting for a fresh sync. Avoid increases.":last.summary} };
          }
          return { key, status, data };
        });
      };
      try {
        await Promise.resolve();
        publish(null, online ? "checking" : "failed");
        if (!online) return;
        const pending = import("@/lib/training/read-routine-day").then(({ readRoutineDay }) =>
          pass === id && isCurrent(h) ? readRoutineDay(h, today, active) : null);
        const data = await withinBudget<RoutineDay | null | undefined>(pending, "prefs", undefined);
        publish(data ?? null, data === undefined ? "failed" : "ready");
      } catch { publish(null, "failed"); }
    };
    void refresh();
    const timer = window.setInterval(refresh, 300000);
    window.addEventListener("focus", refresh);
    window.addEventListener("jados:oura-synced", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      pass++;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("jados:oura-synced", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key, h, today, online, active]);
  if (paused) return { cue: { mode: "rest" as const, date: today, summary: pauseNotice, targets: [] }, notice: pauseNotice, checking: false };
  const current = read?.key === key ? read : null;
  const history = online && current?.status === "ready" && view.reached && !view.unreadable && view.sessions &&
    !view.sessions.some(({ sync, session }) => sync === "conflict" || (sync !== "synced" && session.status === "finished"))
    ? finishedSessions(view.sessions, view.recent) : null;
  const cue = current?.data ? routineCue(active, today, current.data, history) : null;
  const checking = !!active && online && (!current || current.status === "checking");
  const notice = cue?.summary ?? (!active ? null : !online || current?.status === "failed"
    ? "Today’s adjustments are unavailable. Check your routine and avoid increases."
    : checking ? "Checking today’s routine…" : current?.data?.changes.get(today)?.kind === "rest" ? "Today’s workout was moved." : null);
  return { cue, notice, checking, read: current?.data };
}
