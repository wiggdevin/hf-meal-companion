"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Button, { buttonClasses } from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { dayHeading, shiftCalendarDay, weekdayIndex } from "@/lib/today/calendar";
import { weekAdvice } from "@/lib/training/imported-guide";
import { accountEpoch, subscribeSchedule } from "@/lib/training/schedule";
import { setPlan, type Recovery, type WorkoutDay } from "@/lib/training/set-plan";
import { finishedSessions, type Trained } from "@/lib/training/trained";

type Props = { days: WorkoutDay[]; start: string; today: string; recovery: Recovery };

export default function Workout(props: Props) {
  const epoch = useSyncExternalStore(subscribeSchedule, accountEpoch, () => undefined);
  const h = useMemo(() => epoch === undefined ? null : currentAccountOrNull(), [epoch]);
  return h && <Program key={`${epoch}-${props.start}-${props.today}`} h={h} {...props} />;
}

function useHistory(h: AccountHandle) {
  const [history, setHistory] = useState<Trained[] | "offline" | null>(null);
  useEffect(() => {
    let pass = 0;
    async function read() {
      const mine = ++pass;
      try {
        const { recentTrainingSessions, localTrainingSessions } = await import("@/lib/training/sessions-client");
        const [remote, here] = await Promise.all([recentTrainingSessions(h), localTrainingSessions(h)]);
        if (mine === pass && isCurrent(h)) setHistory(here.some((s) => s.sync !== "synced") ? "offline" : finishedSessions(here, remote));
      } catch {
        if (mine === pass && isCurrent(h)) setHistory("offline");
      }
    }
    void read();
    window.addEventListener(SYNCED_EVENT, read);
    window.addEventListener("online", read);
    return () => { pass++; window.removeEventListener(SYNCED_EVENT, read); window.removeEventListener("online", read); };
  }, [h]);
  return history;
}

function Program({ days, start, today, recovery, h }: Props & { h: AccountHandle }) {
  const history = useHistory(h);
  const offset = Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000);
  const [week, select] = useState(() => Math.min(4, Math.max(1, Math.floor(offset / 7) + 1)));
  const advice = weekAdvice[week - 1], first = shiftCalendarDay(start, (week - 1) * 7);
  return <section aria-label="Four-week routine" className="flex flex-col gap-3">
    <div role="group" aria-label="Training week" className="grid grid-cols-4 gap-1">
      {weekAdvice.map((item, i) => <Button key={item.title} variant={week === i + 1 ? "primary" : "secondary"} aria-pressed={week === i + 1}
        onClick={() => select(i + 1)}>{`Wk ${i + 1}`}</Button>)}
    </div>
    <div aria-live="polite"><strong>{advice.title}</strong><p className="m-0 text-caption text-graphite">{advice.detail}</p></div>
    {offset >= 28 && <p className="m-0 text-caption">Four weeks complete. Review your last sessions before starting again.</p>}
    {history === "offline" && <p role="status">Sync your sessions to see weight suggestions.</p>}
    {Array.from({ length: 7 }, (_, i) => {
      const date = shiftCalendarDay(first, i), day = days.find((x) => x.weekday === weekdayIndex(date));
      if (!day) return null;
      const { title, short } = dayHeading(date, today), now = date === today;
      return <Disclosure key={date} variant="row" divider defaultOpen={now} keepMounted={false}
        title={`${now ? title : short} · ${day.name}`} aside={day.minutes > 0 ? `${day.minutes} min` : undefined}>
        {day.note && <p className="mt-0 text-caption text-graphite">{day.note}</p>}
        {now && day.kind === "cardio" && recovery === "ease" && <p>Keep this easy or take a rest day.</p>}
        {day.kind === "lift" && <p className="text-caption">Warm up first. Rest about two minutes between sets. Leave two good reps in reserve.</p>}
        {day.exercises.map((goal, index) => {
          const { count, reps, load, reason } = setPlan(goal, week, date, today, recovery, Array.isArray(history) ? history : []);
          const range = goal.low === goal.high ? goal.low : `${goal.low}–${goal.high}`;
          return <div key={index} className="mb-3 break-words">
            <strong>{goal.name}</strong>
            <ol className="m-0 list-none p-0 text-caption tabular-nums">
              {Array.from({ length: count }, (_, n) => <li key={n} className="flex flex-wrap justify-between gap-1">
                <span>Set {n + 1}</span><span>{load && `${load} · `}{reps[n] ?? range} {goal.unit}</span>
              </li>)}
            </ol>
            {reason && Array.isArray(history) && <p className="m-0 text-caption text-muted">{reason}</p>}
          </div>;
        })}
      </Disclosure>;
    })}
    <Link href="/train" className={buttonClasses({ block: true })}>Open Train</Link>
  </section>;
}
