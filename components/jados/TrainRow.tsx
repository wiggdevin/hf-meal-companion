"use client";
import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useCalendar, type Trainings } from "@/components/training/useCalendar";
import { currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { weekdayIndex, WEEKDAYS } from "@/lib/today/calendar";
import { askOf } from "@/lib/training/plan-slots";
import { accountEpoch, subscribeSchedule } from "@/lib/training/schedule";

type Props = { date: string; minutes?: number };
/** Today's planned session, one tap from the food it belongs with. Nothing planned shows nothing. */
export default function TrainRow(props: Props) {
  const epoch = useSyncExternalStore(subscribeSchedule, accountEpoch, () => undefined);
  const h = useMemo(() => (epoch === undefined ? null : currentAccountOrNull()), [epoch]);
  return h && <Row key={epoch} h={h} {...props} />;
}

const NOTHING: Trainings = { sessions: null, recent: [], reached: null };
const client = () => import("@/lib/training/sessions-client");
/** The same calendar as on Train decides whether the session is still open, so one that was done early is not asked for again. */
function Row({ h, date, minutes }: Props & { h: AccountHandle }) {
  const [trainings, setTrainings] = useState(NOTHING), [pass, setPass] = useState(0);
  const ask = askOf(useCalendar(h, trainings, date), date), planned = ask !== null, open = planned && ask.doneOn === null, read = trainings.sessions !== null;
  useEffect(() => { const again = () => setPass((n) => n + 1); window.addEventListener(SYNCED_EVENT, again); return () => window.removeEventListener(SYNCED_EVENT, again); }, []);
  useEffect(() => {
    if (!planned) return; let live = true;
    void client().then((c) => c.localTrainingSessions(h)).catch(() => []).then((sessions) => { if (live && isCurrent(h)) setTrainings((held) => ({ ...held, sessions })); });
    return () => { live = false; };
  }, [h, planned, pass]);
  // Done on another phone, or longer ago than this one keeps: the account knows. It is asked only while the session looks open.
  useEffect(() => {
    if (!open || !read) return; let live = true;
    void client().then((c) => c.recentTrainingSessions(h)).then((recent) => { if (live && isCurrent(h)) setTrainings((held) => ({ ...held, recent, reached: true })); }, () => undefined);
    return () => { live = false; };
  }, [h, open, read, pass]);
  if (!ask) return null;
  // The minutes are all of today's training, of whatever kind.
  const amount = !read ? "" : ask.doneOn !== null && ask.doneOn !== date ? `Done ${WEEKDAYS[weekdayIndex(ask.doneOn)].slice(0, 3)}`
    : minutes ? `${minutes} min today` : ask.doneOn !== null ? "Done" : ask.minutes ? `About ${ask.minutes} min` : "Open";
  return <Link href="/train" className="nextMeal trainRow"><div><span>Train</span><b>{ask.name}</b></div><span>{amount}</span><span aria-hidden="true">›</span></Link>;
}
