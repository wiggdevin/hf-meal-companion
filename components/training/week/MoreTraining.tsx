"use client";
import { useMemo, useState, type ReactNode, type Ref } from "react";
import Training from "@/components/jados/Training";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure from "@/components/ui/Disclosure";
import ListRow from "@/components/ui/ListRow";
import type { AccountHandle } from "@/lib/device/account";
import type { Workout } from "@/lib/health/workouts";
import { loggedOnly } from "@/lib/training/logged";
import { PROGRAM_LIBRARY, type ProgramTemplate } from "@/lib/training/program-library";
import type { SessionKind } from "@/lib/training/schema";
import { exerciseKey } from "@/lib/training/shared";
import { finishedSessions } from "@/lib/training/trained";
import ActivityShares from "../ActivityShares";
import { CoachingRow } from "../coach/CoachCorner";
import EndurancePlan from "../EndurancePlan";
import HistoryButton from "../HistoryButton";
import NutritionReview from "../NutritionReview";
import PrivateTracks from "../PrivateTracks";
import RecentSessions from "../RecentSessions";
import RideHint from "../RideHint";
import Routines from "../Routines";
import type { DistanceKind, TrainingStore, TrainingView } from "../store";
import StrengthProgram from "../StrengthProgram";
import TrainingInsights from "../TrainingInsights";
import { BtnRow, equipLabel, LIST_CLS, MovementArt, preferredDistance, Stack } from "../ui";

/** A closed row. What is in it reads nothing until it is opened, and from then on it stays, with whatever is being typed in it. */
function Row({ title, children }: { title: string; children: () => ReactNode }) {
  const [open, setOpen] = useState(false), [was, setWas] = useState(false);
  return <Disclosure title={title} variant="row" divider open={open} onOpenChange={(next) => { setOpen(next); setWas(true); }} bodyClassName="flex flex-col gap-4 pb-5 pt-1">{was && children()}</Disclosure>;
}
const LISTED = 5;
/** The runs, and every exercise of the sessions that this phone knows, the last one done first. Each opens its own history. */
function ByExercise({ view }: { view: TrainingView }) {
  const done = finishedSessions(view.sessions ?? [], view.recent).reverse(), names = new Map<string, string>();
  for (const x of done.flatMap((d) => d.exercises ?? [])) if (!names.has(exerciseKey(x))) names.set(exerciseKey(x), x);
  const rows = [...(done.some((d) => d.kind === "run") ? [null] : []), ...names.values()].map((x) => <li key={x ?? ""}>
    <HistoryButton exercise={x} className="w-full break-words py-2 text-body text-charcoal">{x ?? "Runs"}</HistoryButton></li>), more = rows.length - LISTED;
  return rows.length === 0 ? null : <CardFrame as="section" size="sm" title="Records by exercise"><ul className={LIST_CLS}>{rows.slice(0, LISTED)}</ul>
    {more > 0 && <Disclosure title={`${more} more`} variant="row"><ul className={LIST_CLS}>{rows.slice(LISTED)}</ul></Disclosure>}</CardFrame>;
}
/** Everything that is not this week's plan, behind one row. */
export default function MoreTraining({ h, store, view, workouts, tz, runningId, onRace, startLift, problem, onStart, onLog, onProgram, onHelp, onOpenSession }: {
  h: AccountHandle; store: TrainingStore; view: TrainingView; /** The workout log, null while nothing of it is known. */ workouts: readonly Workout[] | null; tz: string; /** The template of the program that runs. */ runningId: string | null; onRace: () => void; startLift: Ref<HTMLButtonElement>; /** Why a start from here did nothing. */ problem: ReactNode;
  /** With the button that was pressed. */ onStart: (kind: SessionKind, from: Element) => void; onLog: (kind: DistanceKind, from: Element) => void; onProgram: (t: ProgramTemplate) => void; onHelp: () => void; onOpenSession: (id: string) => void;
}) {
  const [open, setOpen] = useState(false), logged = useMemo(() => loggedOnly(workouts ?? [], finishedSessions(view.sessions ?? [], view.recent)), [workouts, view.sessions, view.recent]);
  return <Disclosure title="More" variant="row" divider open={open} onOpenChange={setOpen} bodyClassName="flex flex-col pb-3">
    <Stack><BtnRow>
      <Button ref={startLift} onClick={(e) => onStart("lift", e.currentTarget)}>Start lift</Button><Button onClick={(e) => onStart("run", e.currentTarget)}>Start run</Button><Button onClick={(e) => onStart("ride", e.currentTarget)}>Start ride</Button>
      <Button onClick={(e) => onLog("run", e.currentTarget)}>Log run</Button><Button onClick={(e) => onLog("ride", e.currentTarget)}>Log ride</Button></BtnRow>{problem}<RideHint /></Stack>
    <div className="mt-4 flex flex-col">
      <Row title="Programs">{() => <>
        <ul className="m-0 flex list-none flex-col p-0" aria-label="Program library">{PROGRAM_LIBRARY.map((t) => <li key={t.id}><ListRow onClick={() => onProgram(t)} title={t.name}
          trailing={<MovementArt exercise={t.coverExercise} size="sm" decorative />} meta={t.id === runningId ? "Your program now" : `${t.minutesRange.toLowerCase()} · ${t.equipment.includes("gym") ? "Gym, dumbbells or bodyweight" : t.equipment.length === 2 ? "Dumbbells or bodyweight" : equipLabel(t.equipment[0])}`} /></li>)}</ul>
        <Button className="self-start" onClick={onHelp}>Help me pick</Button><Training /><StrengthProgram store={store} tz={tz} /></>}</Row>
      <Routines store={store} tz={tz} shown={open} />
      <Row title="Runs and rides">{() => <><Button className="self-start" onClick={onRace}>Train for a race</Button><EndurancePlan store={store} tz={tz} /><PrivateTracks h={h} /><ActivityShares h={h} /></>}</Row>
      <Row title="History">{() => <><TrainingInsights view={view} logged={logged} unit={preferredDistance(h)} /><ByExercise view={view} />
        <RecentSessions view={view} logged={logged} unit={preferredDistance(h)} onOpen={onOpenSession} onRetry={() => { void store.sync(true); }} /><NutritionReview h={h} /></>}</Row>
      <div className="border-t border-hairline pt-1"><CoachingRow h={h} /></div></div>
  </Disclosure>;
}
