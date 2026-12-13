"use client";

import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import ListRow from "@/components/ui/ListRow";
import Tag from "@/components/ui/Tag";
import { dayText, kindText, timeText, titleText } from "@/lib/training/figures";
import type { TrainingSummary } from "@/lib/training/schema";
import type { TrainingView } from "./store";

type Row = TrainingSummary & { unsent: boolean };

/** Finished sessions: those of the account, and those this phone has not sent yet. Newest first. */
function rowsOf({ sessions, recent }: TrainingView): Row[] {
  const local = (sessions ?? []).filter((s) => s.session.status === "finished").map(({ session, sync }): Row => ({
    id: session.id, kind: session.kind, startedAt: session.startedAt, endedAt: session.endedAt, tz: session.tz,
    title: session.details.title, unsent: sync !== "synced" }));
  const others = recent.filter((r) => !local.some((l) => l.id === r.id)).map((r) => ({ ...r, unsent: false }));
  return [...local, ...others].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

export default function RecentSessions({ view, onOpen, onRetry }: {
  view: TrainingView; onOpen: (id: string) => void; onRetry: () => void;
}) {
  const rows = rowsOf(view);
  if (rows.length === 0 && view.reached === null) return null;
  return <CardFrame as="section" size="sm" title="Recent sessions">
    {rows.length === 0 && view.reached && <p className="m-0 text-caption text-muted">Finished sessions show here.</p>}
    {rows.length > 0 && <ul className="m-0 flex list-none flex-col p-0">
      {rows.map((row) => <li key={row.id}><ListRow title={titleText(row)} onClick={() => onOpen(row.id)}
        meta={`${kindText(row.kind)}, ${dayText(row.startedAt, row.tz)}, ${timeText(row.startedAt, row.tz)}`}
        trailing={row.unsent ? <Tag tone="yellow">Not sent yet</Tag> : undefined} /></li>)}
    </ul>}
    {view.reached === false && <div className="flex flex-wrap items-center gap-2">
      <p className="m-0 min-w-0 flex-1 basis-40 text-caption text-muted">Earlier sessions can&apos;t be shown without a connection.</p>
      <Button variant="ghost" onClick={onRetry}>Try again</Button>
    </div>}
  </CardFrame>;
}
