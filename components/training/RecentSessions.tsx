"use client";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import ListRow from "@/components/ui/ListRow";
import Tag from "@/components/ui/Tag";
import { workoutMinutes, type Workout } from "@/lib/health/workouts";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, factsText, kindText, loggedFacts, timeText, titleText } from "@/lib/training/figures";
import { loggedName, sourceText } from "@/lib/training/logged";
import type { TrainingSummary } from "@/lib/training/schema";
import { activeMs } from "@/lib/training/shared";
import type { TrainingView } from "./store";

type Session = TrainingSummary & { unsent: boolean };
const SHOWN = 20;
const when = (at: string, tz: string) => `${dayText(at, tz)}, ${timeText(at, tz)}`;
const metaOf = (first: string, facts: string[]) => facts.length === 0 ? first : <>{first} <span className="block">{facts.join(" · ")}</span></>;
/** Sessions of Train, which open, and the workouts that came from elsewhere (`logged`), which say from where. */
export default function RecentSessions({ view, logged = [], unit, onOpen, onRetry }: {
  view: TrainingView; logged?: readonly Workout[]; unit: DistanceUnit; onOpen: (id: string) => void; onRetry: () => void;
}) {
  const local = (view.sessions ?? []).filter((s) => s.session.status === "finished").map(({ session, sync }): Session => ({
    id: session.id, kind: session.kind, startedAt: session.startedAt, endedAt: session.endedAt,
    tz: session.tz, title: session.details.title, unsent: sync !== "synced", distanceM: session.details.distanceM,
    minutes: session.endedAt === null ? null : activeMs(session, new Date(session.endedAt)) / 60_000 }));
  const sessions = [...local, ...view.recent.filter((r) => !local.some((l) => l.id === r.id)).map((r) => ({ ...r, unsent: false }))];
  const rows = [
    ...sessions.map((row) => ({ at: row.startedAt, item: <li key={row.id}><ListRow title={titleText(row)} onClick={() => onOpen(row.id)}
      meta={metaOf(`${kindText(row.kind)}, ${when(row.startedAt, row.tz)}`, factsText(row.kind, row.distanceM, row.minutes && row.minutes * 60_000, unit))} trailing={row.unsent ? <Tag tone="yellow">Not sent yet</Tag> : undefined} /></li> })),
    ...logged.map((w) => ({ at: w.start, item: <li key={w.id}><ListRow title={loggedName(w)} meta={metaOf(`${sourceText(w)}, ${when(w.start, w.tz)}`, loggedFacts(w, unit))} trailing={`${workoutMinutes(w)} min`} /></li> })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((r) => r.item), more = rows.length - SHOWN;
  if (rows.length === 0 && view.reached === null) return null;
  return <CardFrame as="section" size="sm" title="Recent sessions">
    {rows.length === 0 && view.reached && <p className="m-0 text-caption text-muted">Finished sessions show here.</p>}
    {rows.length > 0 && <ul className="m-0 flex list-none flex-col p-0">{rows.slice(0, SHOWN)}</ul>}
    {more > 0 && <Disclosure title={`${more} earlier`} variant="row"><ul className="m-0 flex list-none flex-col p-0">{rows.slice(SHOWN)}</ul></Disclosure>}
    {view.reached === false && <div className="flex flex-wrap items-center gap-2">
      <p className="m-0 min-w-0 flex-1 basis-40 text-caption text-muted">Earlier sessions can&apos;t be shown without a connection.</p>
      <Button variant="ghost" onClick={onRetry}>Try again</Button></div>}
  </CardFrame>;
}
