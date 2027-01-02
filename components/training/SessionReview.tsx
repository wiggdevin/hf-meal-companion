"use client";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { flushSync } from "react-dom";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import Disclosure, { DisclosurePanel } from "@/components/ui/Disclosure";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { rememberTrainingPrefs, type DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, distanceText, fromMetres, heartText, kindText, lengthText, loadText, pace, paceName, repsText, setText, sideText, timeInput,
  timeText, titleText, UNKNOWN } from "@/lib/training/figures";
import { ImportLinkError, importModalityLabel, linkWatchImport, readSessionImportLink, unlinkWatchImport,
  type SessionImportLinkState, type WatchImportItem } from "@/lib/training/import-link-client";
import type { TrainingConflict } from "@/lib/training/local-entries";
import { harderThan } from "@/lib/training/movement-guide";
import { EASY_EFFORT, readNextTime, type Advice, type Ineligible, type NextTimeAnswer } from "@/lib/training/next-time";
import { pastInstantAt } from "@/lib/training/past-instant";
import { repRange } from "@/lib/training/progression";
import type { TrainingSession } from "@/lib/training/schema";
import { guideOf } from "@/lib/training/session-guide";
import { activeMs, countSets, DETAILS, exerciseKey, liftedOf, refuseChanged } from "@/lib/training/shared";
import { useOnline } from "@/lib/use-online";
import { dateInZone } from "@/lib/zoned-time";
import HistoryButton from "./HistoryButton";
import { focusAfter } from "./place";
import { BUSY, DistanceField, EffortAndEnergy, parseDistance, parseEffort, parseEnergy, SetRow, setsByExercise } from "./sets";
import { distanceConflictOf, type Refusal, type TimedOp, type TrainingStore } from "./store";
import { AccountGate, AlertLine, Aside, BtnRow, Figure, LIST_CLS, preferredDistance, Stack } from "./ui";

type Patch = Extract<TimedOp, { type: "details" }>["patch"];
type NtAnswer = NextTimeAnswer | { state: "offline" | "unsent" };
const OFF_LINK = "Linking a watch workout needs a connection.";
const OFF_UNLINK = "Unlinking a watch workout needs a connection.";
const IMPORT_ERR: Record<string, string> = {
  import_already_linked: "That watch workout is already linked to another session.",
  session_already_linked: "This session is already linked to another watch workout.",
  session_not_finished: "Only a finished session can link to a watch workout.",
  workout_not_found: "That watch workout is no longer available.",
  not_an_import: "Only an imported watch workout can be linked.",
  unavailable: "Watch workout linking is not available right now.",
};
const WHY_NOT: Record<Ineligible, string> = {
  no_completed_set: "No set of this exercise was completed.",
  sides_differ: "The two sides were recorded in different ways, so they can't be compared.",
  no_load: "The last completed set has no weight above zero.",
  no_reps: "The last completed set has no reps recorded.",
  reps_range: "This example covers sets of 1 to 99 reps.",
  no_effort: "The last completed set has no effort recorded.",
};
const PENDING: Record<Exclude<NtAnswer["state"], "advice">, readonly [string, string]> = {
  offline: ["Next time needs a connection", "Your lift is safe. Try again when you are back online."],
  unsent: ["This lift isn't fully saved to your account yet",
    "Next time reads the saved copy. Try again once everything here is saved."],
  changed: ["Your account holds a different copy of this lift", "Try again to get that copy, and check the sets shown here."],
  missing: ["This lift can't be read in your account's saved day", "What is recorded here stays as it is. Try again to check for it."],
  failed: ["Your saved day couldn't be read", "Your lift is unchanged. Try again in a moment."],
};
const sameDayTime = (at: string, ref: string, tz: string, refTz = tz) =>
  dayText(at, tz) === dayText(ref, refTz) ? timeText(at, tz) : `${dayText(at, tz)}, ${timeText(at, tz)}`;
const linkErr = (e: unknown, a: "load" | "link" | "unlink") => e instanceof ImportLinkError ? (IMPORT_ERR[e.code ?? ""] ?? e.message)
  : a === "link" ? OFF_LINK : a === "unlink" ? OFF_UNLINK : "Couldn't check watch workouts. Needs a connection.";
/** Finished session review with inline correction, distance conflict resolution, Next time, and watch import linking. */
export default function SessionReview({ store, session, conflicts = [], readOnly, synced = true, onClose }: {
  store: TrainingStore; session: TrainingSession; conflicts?: TrainingConflict[];
  readOnly: boolean; synced?: boolean; onClose?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState<Refusal>(null);
  const [reconnectTick, setReconnectTick] = useState(0);
  const online = useOnline();
  const prevOnline = useRef(online);
  const onlineRef = useRef(online);
  const panel = useId(); const correct = useRef<HTMLButtonElement>(null);
  const { details, tz } = session;
  const end = session.endedAt;
  const active = end === null ? null : activeMs(session, new Date(end));
  const paused = end === null || active === null ? 0 : Date.parse(end) - Date.parse(session.startedAt) - active;
  const unit = preferredDistance(store.h), went = pace(session.kind, details.distanceM, active, unit);
  const dc = readOnly ? null : distanceConflictOf(session, conflicts);
  useEffect(() => {
    const wasOff = !prevOnline.current; onlineRef.current = online; prevOnline.current = online;
    if (!readOnly && session.status === "finished" && wasOff && online) void store.refreshSession(session.id);
  }, [online, readOnly, session.id, session.status, store]);
  useEffect(() => {
    if (readOnly || session.status !== "finished") return;
    const onOnline = () => { if (onlineRef.current) { setReconnectTick((n) => n + 1); void store.refreshSession(session.id); } };
    window.addEventListener("online", onOnline); return () => window.removeEventListener("online", onOnline);
  }, [readOnly, session.id, session.status, store]);
  const chooseDist = async (choice: "keep_theirs" | "use_mine", pressed: Element) => {
    if (!dc || resolving) return; setResolving(true); setResolveError(null);
    const failed = await store.resolveDistanceConflict(session.id, dc.opId, choice, dc.mineM); setResolveError(failed); setResolving(false);
    if (!failed) focusAfter(pressed, correct.current);
  };
  const closeDetails = () => {
    const at = document.activeElement; setEditing(false);
    focusAfter(at && document.getElementById(panel)?.contains(at) ? at : document.body, correct.current);
  };
  return <>
    {dc && <CardFrame as="section" size="sm" title={`Two distances were entered for this ${kindText(session.kind).toLowerCase()}`}>
      <p className="m-0 text-caption text-graphite">Your account holds {distanceText(dc.theirsM, unit)}, while this device entered{" "}
        {distanceText(dc.mineM, unit)}. Choose which distance to keep.</p>
      <BtnRow>
        <Button variant="secondary" {...(resolving ? BUSY : {})}
          onClick={(e) => { void chooseDist("keep_theirs", e.currentTarget); }}>{`Keep ${distanceText(dc.theirsM, unit)}`}</Button>
        <Button variant="primary" {...(resolving ? BUSY : {})}
          onClick={(e) => { void chooseDist("use_mine", e.currentTarget); }}>{`Use ${distanceText(dc.mineM, unit)}`}</Button></BtnRow>
      {resolveError && <AlertLine text={resolveError.message} />}
    </CardFrame>}
    <CardFrame as="section" title={titleText({ kind: session.kind, title: details.title })}
      meta={`${kindText(session.kind)}, ${dayText(session.startedAt, tz)}`}
      aside={onClose && <Button variant="ghost" onClick={onClose}>Close</Button>}>
      <dl className="m-0 flex flex-col divide-y divide-hairline">
        <Figure label="Time" value={end === null ? `${timeText(session.startedAt, tz)} to unknown`
          : `${timeText(session.startedAt, tz)} to ${sameDayTime(end, session.startedAt, tz)}`} />
        <Figure label="Active time" value={active === null ? UNKNOWN : lengthText(active)} />
        {paused >= 1000 && <Figure label="Paused" value={lengthText(paused)} />}
        {session.kind !== "lift" ? <Figure label="Distance" value={distanceText(details.distanceM, unit)} />
          : <Figure label="Sets done" value={String(countSets(liftedOf(session)))} />}
        {went && <Figure label={paceName(session.kind)} value={went.join(" ")} />}
        <Figure label="Effort" value={details.rpe === null ? UNKNOWN : `${details.rpe} of 10`} />
        <Figure label="Active energy" value={details.activeKcal === null ? UNKNOWN : `${Math.round(details.activeKcal)} kcal`} />
        {details.notes && <Figure label="Notes" value={details.notes} />}</dl>
      {session.kind === "run" && <HistoryButton exercise={null} className="self-start text-caption font-semibold text-charcoal underline">See all your runs</HistoryButton>}
      {!readOnly && <div>
        <Button ref={correct} variant="secondary" aria-expanded={editing} aria-controls={panel}
          onClick={() => setEditing(!editing)}>{editing ? "Close details" : "Correct details"}</Button>
        <DisclosurePanel id={panel} open={editing} keepMounted={false}>
          <DetailsForm store={store} session={session} onDone={closeDetails} /></DisclosurePanel>
      </div>}
      {!readOnly && session.kind === "lift" && session.status === "finished" && (
        <AccountGate h={store.h}><NextTime store={store} session={session} synced={synced} /></AccountGate>)}
      {!readOnly && session.status === "finished" && <ImportLinkRow key={session.id} h={store.h}
        session={session} synced={synced} refreshKey={reconnectTick} />}</CardFrame>
    {setsByExercise(session).map(({ name, sets }) => <CardFrame key={exerciseKey(name)} as="section" size="sm" title={<HistoryButton exercise={name} className="break-words underline">{name}</HistoryButton>}>
      <ol className={LIST_CLS}>{sets.map((s) => <SetRow key={s.id} store={store} session={session} set={s} readOnly={readOnly}
        onRemoved={(pressed) => focusAfter(pressed, correct.current)} />)}</ol>
    </CardFrame>)}
  </>;
}
const initFields = (s: TrainingSession, unit: DistanceUnit) => {
  const end = s.endedAt ?? s.startedAt;
  return {
    title: s.details.title ?? "", notes: s.details.notes ?? "",
    effort: s.details.rpe === null ? "" : String(s.details.rpe),
    energy: s.details.activeKcal === null ? "" : String(s.details.activeKcal),
    distance: s.details.distanceM === null ? "" : fromMetres(s.details.distanceM, unit),
    startDay: dateInZone(new Date(s.startedAt), s.tz) ?? "", startTime: timeInput(new Date(s.startedAt), s.tz),
    endDay: dateInZone(new Date(end), s.tz) ?? "", endTime: timeInput(new Date(end), s.tz),
  };
};
function DetailsForm({ store, session, onDone }: { store: TrainingStore; session: TrainingSession; onDone: () => void }) {
  const [seen] = useState(session);
  const [openedUnit] = useState<DistanceUnit>(() => preferredDistance(store.h));
  const [unit, setUnit] = useState(openedUnit);
  const [first] = useState(() => initFields(session, openedUnit));
  const [now, setNow] = useState(first);
  const [refusal, setRefusal] = useState<Refusal>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [metres, effort, energy] = [parseDistance(now.distance, unit), parseEffort(now.effort), parseEnergy(now.energy)];
  const edit = (k: keyof typeof first) => (v: string) => setNow({ ...now, [k]: v });
  const changed = (...keys: (keyof typeof first)[]) => keys.some((k) => now[k] !== first[k]);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setRefusal(null);
    const d = new Date();
    const start = now.startDay && now.startTime ? pastInstantAt(now.startDay, now.startTime, session.tz, d, new Date(seen.startedAt)) : null;
    const end = now.endDay && now.endTime ? pastInstantAt(now.endDay, now.endTime, session.tz, d, new Date(seen.endedAt ?? seen.startedAt), start ?? undefined) : null;
    if (!start || !end) { setProblem("Enter a day and a time for the start and the end."); return; }
    setProblem(null);
    const patch: Patch = {
      ...(changed("title") && { title: now.title.trim() || null }),
      ...(changed("notes") && { notes: now.notes.trim() || null }),
      ...(changed("effort") && { rpe: effort.value }), ...(changed("energy") && { activeKcal: energy.value }),
      ...((changed("distance") || (unit !== openedUnit && now.distance !== "")) && { distanceM: metres.value }),
      ...(changed("startDay", "startTime") && { startedAt: start.toISOString() }),
      ...(changed("endDay", "endTime") && { endedAt: end.toISOString() }),
    };
    if (!Object.keys(patch).length) { onDone(); return; }
    const failed = await store.change(session.id, (s) => {
      refuseChanged(seen.details, s.details, DETAILS); return [{ type: "details", baseRev: seen.detailsRev, patch }]; });
    if (!failed) onDone();
    else setRefusal(failed.code === "invalid"
      ? { ...failed, message: "The end has to be after the start, and neither can be in the future." } : failed);
  };
  const dateRow = (p: "start" | "end", label: string) => <div className="flex items-start gap-2">
    <Field id={`details-${p}-day`} label={`${label} on`} type="date" className="flex-1"
      value={now[`${p}Day`]} onChange={(e) => edit(`${p}Day`)(e.target.value)} />
    <Field id={`details-${p}-time`} label={`${label} at`} type="time"
      value={now[`${p}Time`]} onChange={(e) => edit(`${p}Time`)(e.target.value)} />
  </div>;
  return (
    <form className="flex flex-col gap-3 pt-3" onSubmit={(e) => { void save(e); }}>
      <Field id="details-title" label="Name (optional)" value={now.title} maxLength={120} onChange={(e) => edit("title")(e.target.value)} />
      {session.kind !== "lift" && <DistanceField id="details-distance" text={now.distance} unit={unit} valid={metres.valid}
        onText={edit("distance")} onUnit={(n) => { setUnit(n); rememberTrainingPrefs(store.h, { distanceUnit: n }); }} />}
      <EffortAndEnergy id="details" effort={now.effort} energy={now.energy} onEffort={edit("effort")} onEnergy={edit("energy")} />
      {dateRow("start", "Started")}{dateRow("end", "Ended")}
      <Field id="details-notes" label="Notes (optional)" value={now.notes} maxLength={500} onChange={(e) => edit("notes")(e.target.value)} />
      {(problem ?? refusal?.message) && <AlertLine text={(problem ?? refusal?.message)!} />}
      <BtnRow>
        <Button variant="secondary" type="submit" disabled={!metres.valid || !effort.valid || !energy.valid}>Save details</Button>
        <Button variant="tertiary" onClick={onDone}>Cancel</Button></BtnRow></form>);
}
function NextTime({ store, session, synced }: { store: TrainingStore; session: TrainingSession; synced: boolean }) {
  const { h } = store;
  const [ask, setAsk] = useState<{ about: string; answer: NtAnswer | null } | null>(null);
  const about = [h.userId, h.epoch, session.id, session.rev, synced].join(":");
  const shown = ask?.about === about ? ask : null;
  const answer = shown?.answer ?? null; const button = useRef<HTMLButtonElement>(null);
  const read = async () => {
    if (!synced || navigator.onLine === false) {
      setAsk({ about, answer: { state: navigator.onLine === false ? "offline" : "unsent" } }); return;
    }
    const mine = { about, answer: null }; setAsk(mine);
    try { const next = await readNextTime(h, session, repRange(guideOf(h, session)?.base)?.high); setAsk((cur) => (cur === mine ? { about, answer: next } : cur)); }
    catch { setAsk((cur) => (cur === mine ? null : cur)); }
  };
  const retry = () => {
    if (answer?.state === "changed" || answer?.state === "missing") void store.open(session.id);
    if (answer?.state === "unsent") void store.sync(); void read();
    // It goes while the day is read. Without a connection, or with something unsent, the same button is there again.
    if (synced && navigator.onLine !== false) focusAfter(document.activeElement ?? document.body, button.current);
  };
  const busy = shown !== null && answer === null;
  const guide = guideOf(h, session)?.week;
  if (guide?.mode === "lift" && guide.targets) {
    return <Link href="/routine#training" className="tap inline-flex min-h-11 items-center font-semibold text-link">
      Check your routine before the next lift
    </Link>;
  }
  return (
    <section aria-label="Next time" className="border-t border-hairline pt-3"><AutoHeight><Stack>
      <div><Button ref={button} variant="secondary" {...(busy ? BUSY : {})}
        onClick={() => { if (!busy) void read(); }}>Next time</Button></div>
      <div aria-live="polite">
        {busy && <Aside>Reading your saved lift…</Aside>}
        {answer?.state === "advice" && <AdviceList advice={answer.advice} />}</div>
      {answer && answer.state !== "advice" && <Notice tone={answer.state === "failed" ? "error" : "attention"}
        title={PENDING[answer.state][0]} action={{ label: "Try again", onClick: retry }}>{PENDING[answer.state][1]}</Notice>}
    </Stack></AutoHeight></section>);
}
const whyText = (a: Extract<Advice, { eligible: true }>) => a.why === "harder" ? `Every set reached ${repsText(a.next.reps)}, so more reps stop helping.`
  : a.why === "one_more_rep" ? `Effort was ${EASY_EFFORT} or lower, so the example adds one rep${a.next.load === null ? "" : " at the same weight"}.`
    : `Effort was above ${EASY_EFFORT}, so the example repeats the same ${a.next.load === null ? "" : "weight and "}reps.`;
const AdviceList = ({ advice }: { advice: Advice[] }) => advice.length === 0
  ? <Notice tone="neutral" title="No sets were recorded in this lift" />
  : <Stack gap={2}>
    <ul className={LIST_CLS}>{advice.map((a) => <li key={exerciseKey(a.exercise)} className="flex flex-col gap-0.5 py-2">
      <span className="break-words text-caption font-semibold text-charcoal">{a.exercise}</span>
      <span className={a.eligible ? "text-body text-charcoal" : "text-body text-graphite"}>
        {!a.eligible ? "No example for this one" : a.why === "harder" ? `Try ${harderThan(a.exercise) ?? "a harder version"}, or add a little weight`
          : `Try ${loadText(a.next)}, ${repsText(a.next.reps)}`}</span>
      {a.last && <span className="break-words text-caption text-graphite">
        {`${a.weaker ? "Weaker side" : "Last completed set"}: ${[sideText(a.last.side), setText(a.last)].filter(Boolean).join(", ")}`}</span>}
      <span className="text-caption text-muted">{a.eligible ? whyText(a) : WHY_NOT[a.why]}</span>
    </li>)}</ul>
    <Aside>A simple example rule, not a training plan. Nothing here is saved or changes what you recorded.</Aside>
  </Stack>;
function ImportLinkRow({ h, session, synced, refreshKey = 0 }: {
  h: AccountHandle; session: TrainingSession; synced: boolean; refreshKey?: number;
}) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SessionImportLinkState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const pendingReq = useRef<{ key: string; id: string } | null>(null);
  const writes = useRef(0);
  useEffect(() => {
    if (!online || !synced) return;
    let active = true;
    const before = writes.current, fresh = () => active && isCurrent(h) && before === writes.current; // Read before a link was made, it can say the opposite.
    readSessionImportLink(h, session.id).then(
      (next) => { if (fresh()) { setLoadError(null); setState(next); } },
      (e: unknown) => { if (fresh() && !(e instanceof AccountChanged)) setLoadError(linkErr(e, "load")); });
    return () => { active = false; };
  }, [h, session.id, online, synced, reloadCount, refreshKey]);
  const place = useRef<HTMLDivElement>(null);
  const act = async (action: "link" | "unlink", item: WatchImportItem, pressed: Element) => {
    if (busy !== null) return; setActionError(null);
    if (!online) { setActionError(action === "link" ? OFF_LINK : OFF_UNLINK); return; }
    if (!synced) { setActionError("Wait for this session to finish saving to your account."); return; }
    const key = `${action}:${item.id}`;
    const reqId = pendingReq.current?.key === key ? pendingReq.current.id : (pendingReq.current = { key, id: crypto.randomUUID() }).id;
    setBusy(item.id);
    try {
      const next = action === "link"
        ? await linkWatchImport(h, session.id, item.id, reqId) : await unlinkWatchImport(h, session.id, item.id, reqId);
      if (!isCurrent(h)) return;
      writes.current += 1; pendingReq.current = null; window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); // The workout is this session's now, or one of its own again.
      flushSync(() => { setLoadError(null); setState({ linked: next.linked, candidates: next.candidates }); if (action === "link") setOpen(false); });
      focusAfter(pressed, place.current?.querySelector("button"));
    } catch (e) {
      if (e instanceof AccountChanged || !isCurrent(h)) return;
      if (e instanceof ImportLinkError && [404, 409, 422].includes(e.status)) pendingReq.current = null;
      setActionError(linkErr(e, action));
    } finally { if (isCurrent(h)) setBusy(null); }
  };
  const itemRow = (item: WatchImportItem, action: "link" | "unlink") => {
    const label = [importModalityLabel(item.modality), `${item.minutes} min`, heartText(item.avgHrBpm)].filter(Boolean).join(" · ");
    const when = sameDayTime(item.start, session.startedAt, item.tz, session.tz);
    return <div className="flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        {action === "unlink" && <Aside>Linked watch workout</Aside>}
        <p className="m-0 break-words text-body text-charcoal">{label}</p><Aside>{when}</Aside></div>
      <Button variant="secondary" {...(busy !== null ? BUSY : {})} onClick={(e) => { void act(action, item, e.currentTarget); }}
        aria-label={action === "link" ? `Link ${importModalityLabel(item.modality)}, ${item.minutes} min, ${when}` : undefined}>
        {action === "link" ? "Link" : "Unlink"}</Button>
    </div>;
  };
  if (state?.linked) return <div ref={place}><AutoHeight className="border-t border-hairline pt-3"><Stack gap={2}>
    {itemRow(state.linked, "unlink")}{!online && !actionError && <Aside>{OFF_UNLINK}</Aside>}
    {actionError && <AlertLine text={actionError} />}
  </Stack></AutoHeight></div>;
  const cands = state?.candidates ?? [];
  return (
    <div ref={place}><Disclosure variant="row" size="sm" divider title="Link a watch workout" open={open} keepMounted={false}
      onOpenChange={(n) => { setOpen(n); setActionError(null); if (n && online && synced) setReloadCount((c) => c + 1); }}>
      <AutoHeight className="flex flex-col gap-2 pt-1">
        {!online ? <Aside>{OFF_LINK}</Aside> : !synced ? <Aside>Waiting for this session to finish saving to your account.</Aside>
          : loadError ? <Notice tone="error" title={loadError}
            action={{ label: "Try again", onClick: () => {
              setLoadError(null); setReloadCount((c) => c + 1);
              focusAfter(document.activeElement ?? document.body, place.current?.querySelector("button")); } }} />
          : !state ? <Aside>Checking watch workouts…</Aside>
          : !cands.length ? <Aside>No unlinked watch workouts within a day of this session.</Aside>
          : <ul className={LIST_CLS}>{cands.map((item) => <li key={item.id} className="py-2">{itemRow(item, "link")}</li>)}</ul>}
        {actionError && <AlertLine text={actionError} />}</AutoHeight></Disclosure></div>);
}
