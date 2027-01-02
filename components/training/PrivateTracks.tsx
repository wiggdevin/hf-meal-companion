"use client";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type RefObject } from "react";
import Button from "@/components/ui/Button";
import Chip from "@/components/ui/Chip";
import Disclosure, { DisclosurePanel } from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, distanceText, lengthText, METRES, pace, paceName, timeText, UNKNOWN } from "@/lib/training/figures";
import { keepDraft, readDraft } from "@/lib/training/kept-drafts";
import type { RouteDraft } from "@/lib/training/route-file";
import { exampleTrack, MAX_TRACK_BYTES, movingMs, trackSplits, trackSummary, type Track, type TrackSummary } from "@/lib/training/track";
import { deleteTrack, parseTrackFile, readTrack, readTracks, saveTrack, upsertTrackSummary, type TrackConflictReason, type TrackDeleted, type TrackRead,
  type TrackSaved, type TracksRead } from "@/lib/training/tracks-client";
import AskFirst from "./AskFirst";
import { focusAfter } from "./place";
import RouteTrace from "./RouteTrace";
import { ChipGroup } from "./sets";
import { AccountGate, Aside, BtnRow, Figure, H3_CLS, LIST_CLS, plural, preferredDistance, RowText, Stack, StatusLine, useAbortSlot,
  useFocusOnStep, useFocusSwap } from "./ui";

type ListState = TracksRead | { state: "unread" | "reading" };
type Candidate = { track: RouteDraft; summary: Omit<TrackSummary, "sport">; origin: "file" | "example"; /** The file does not say what sport it was. */ asks: boolean;
  /** The same file was saved before. */ held: boolean; /** How many points the file has, where the route keeps fewer. */ points?: number };
type SaveTrouble = Exclude<TrackSaved["state"], "saved" | "conflict"> | TrackConflictReason;
type SelectedState = { state: "read"; summary: TrackSummary; track: Track }
  | { state: "reading" | "offline" | "not_found" | "failed"; summary: TrackSummary };
type Row = readonly ["attention" | "error", string, string, boolean?];
const SPORT: Record<Track["sport"], string> = { run: "Run", ride: "Ride" };
const SOURCE: Record<Track["source"], string> = { healthkit: "Apple Health", recorder: "Recorder" };
/** The id of an imported file is made from its points, which is version 5. The recorder and Apple Health give out random ones. */
const isImported = (t: Pick<Track, "id">) => t.id.charAt(14) === "5";
const sourceName = (s: Pick<TrackSummary, "id" | "source">) => isImported(s) ? "Imported file" : SOURCE[s.source];
/** The content of the file decides, so this only has to let it be picked. Android has no name for .tcx and calls it a stream of bytes. */
const ACCEPT = ".gpx,.tcx,.json,application/gpx+xml,application/vnd.garmin.tcx+xml,application/xml,text/xml,application/json,application/octet-stream";
const NS = "Nothing was saved.";
const NO = "Nothing was overwritten.";
const SAVE_T: Record<SaveTrouble, Row> = {
  offline: ["attention", "Saving a route needs a connection", "Your preview is still here. Save again when you are back online."],
  healthkit_source_missing: ["attention", "Apple Health source needed",
    `Connect an active Apple Health source before saving this route. ${NS}`],
  healthkit_source_ambiguous: ["attention", "More than one Apple Health source is active",
    `Keep one active Apple Health source connected before saving this route. ${NS}`],
  source_conflict: ["error", "This route conflicts with your connected source",
    `${NO} Check your connected source and saved routes.`, true],
  workout_deleted: ["attention", "This workout was deleted",
    `A deleted workout cannot be restored by saving this route again. ${NS}`, true],
  workout_ambiguous: ["attention", "More than one Apple Health workout matches",
    `This route couldn't be matched to a single Apple Health workout. ${NS}`, true],
  workout_mismatch: ["attention", "This route doesn't match the existing Apple Health workout",
    `${NO} Check the saved activity before trying again.`, true],
  track_conflict: ["attention", "A different route is already saved for this activity",
    `${NO} Refresh the list to check what is saved.`, true],
  workout_conflict: ["attention", "Another workout is already saved for this recording",
    `${NO} Refresh the list to check what is saved.`, true],
  conflict: ["attention", "Your account already holds a different route for this activity",
    `${NO} Refresh the list to check what is saved.`, true],
  too_large: ["error", "This route is larger than the 2 MiB limit", `Choose a smaller route file. ${NS}`],
  invalid: ["error", "This route file was not accepted", `Check that the file matches the private route format. ${NS}`],
  failed: ["error", "We couldn't confirm that this route was saved",
    "Your preview is still here. You can try saving again without creating a second route."],
};
const SEL_ERR: Record<"offline" | "not_found" | "failed", readonly ["attention" | "error", string, string, boolean]> = {
  offline: ["attention", "This route needs a connection", "Connect to load this route preview.", true],
  not_found: ["attention", "That route is no longer in your account", "Refresh the list to see what is saved now.", false],
  failed: ["error", "This route couldn't be loaded", "Try again in a moment.", true],
};
const DEL_T: Record<Exclude<TrackDeleted["state"], "deleted">, readonly ["attention" | "error", string, string]> = {
  offline: ["attention", "Deleting a route needs a connection", "It is still in your account. Try again when you are back online."],
  failed: ["error", "We couldn't confirm that this route was deleted", "It may still be in your account. Try again in a moment."],
};
const durationMs = (s: Pick<TrackSummary, "start" | "end">) => {
  const ms = Date.parse(s.end) - Date.parse(s.start); return Number.isFinite(ms) && ms > 0 ? ms : 0;
};
const recLabel = (s: Pick<TrackSummary, "start" | "tz">) => {
  // A file can be years old.
  const label = (tz: string) => { const [year, now] = [s.start, Date.now()].map((at) => new Date(at).toLocaleDateString("en-US", { timeZone: tz, year: "numeric" }));
    return `${dayText(s.start, tz)}${year === now ? "" : `, ${year}`}, ${timeText(s.start, tz)}`; };
  try { return label(s.tz); } catch { return label("UTC"); }
};
const catchAcc = <T extends { state: string }>(h: AccountHandle) => (e: unknown): T | null =>
  e instanceof AccountChanged && !isCurrent(h) ? null : ({ state: "failed" } as T);
/** Saves not answered yet, by the previewed route, so a screen drawn again can wait for the one already sent. */
const sending = new WeakMap<RouteDraft, Promise<TrackSaved | null>>();
function send(h: AccountHandle, track: Track) {
  const sent = saveTrack(h, track).catch(catchAcc<TrackSaved>(h)).then((ans) => {
    sending.delete(track);
    // Saved after its screen was left: the preview must not come back as if it were not.
    if (ans?.state === "saved" && readDraft<Candidate>(h, "route")?.track === track) keepDraft(h, "route", null);
    if (ans?.state === "saved") window.dispatchEvent(new Event(BODY_CHANGED_EVENT)); // It is a workout now: the week and the history read again.
    return ans;
  });
  sending.set(track, sent);
  return sent;
}
/** Private routes (JADOS 05b): on-demand list, local SVG preview for an imported file or example, uncached across accounts. */
export default function PrivateTracks({ h }: { h: AccountHandle }) {
  return <AccountGate h={h}><TracksPanel h={h} /></AccountGate>;
}
function TracksPanel({ h }: { h: AccountHandle }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ListState>({ state: "unread" });
  const [candidate, setPreviewed] = useState(() => readDraft<Candidate>(h, "route"));
  const setCandidate = (next: Candidate | null) => { keepDraft(h, "route", next); setPreviewed(next); };
  const [importError, setImportError] = useState<string | null>(null);
  const [left] = useState(() => (candidate ? sending.get(candidate.track) : undefined));
  const [saving, setSaving] = useState(left !== undefined);
  const [saveTrouble, setSaveTrouble] = useState<SaveTrouble | null>(null);
  const [unsureSave, setUnsureSave] = useState(false);
  const [selected, setSelected] = useState<SelectedState | null>(null);
  const [said, setSaid] = useState("");
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseFileBtn = useRef<HTMLButtonElement>(null);
  const previewH = useRef<HTMLHeadingElement>(null);
  const fileSeq = useRef(0);
  const savingRef = useRef(left !== undefined);
  const listSlot = useAbortSlot(h);
  const detailSlot = useAbortSlot(h);
  const place = useRef<HTMLDivElement>(null);
  const saveBtn = useRef<HTMLButtonElement>(null);
  // While the list is read again there is no import button to go back to.
  const back = useCallback(() => chooseFileBtn.current ?? place.current, []);
  useFocusSwap(candidate !== null, previewH, back, true);
  useEffect(() => { // A browser takes the keyboard off a button that waits disabled.
    const save = saveBtn.current; if (!saving || !save) return;
    return () => { if (save.isConnected) focusAfter(save, save); };
  }, [saving]);
  const unit = preferredDistance(h);
  const cancelDetail = () => { detailSlot.cancel(); setSelected(null); };
  const loadList = async () => {
    const req = listSlot.begin(); setList({ state: "reading" });
    const next = await readTracks(h, { signal: req.signal }).catch(catchAcc<TracksRead>(h));
    if (req.alive() && next !== null) setList(next);
  };
  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) { listSlot.cancel(); if (!candidate) cancelDetail(); return; }
    if (!candidate) { setSaid(""); setImportError(null); cancelDetail(); void loadList(); }
    else if (list.state === "unread") void loadList(); // A preview kept from before: the list under it is still to be read.
  };
  const openCandidate = (read: RouteDraft, origin: Candidate["origin"], points?: number) => {
    cancelDetail(); setImportError(null); setSaveTrouble(null); setUnsureSave(false); setSaid("");
    // The same file again is the same route. With the zone and the sport it was saved with, the account knows it.
    const held = list.state === "read" && isImported(read) ? list.tracks.find((t) => t.id === read.id) : undefined;
    const track: RouteDraft = held ? { ...read, tz: held.tz, sport: held.sport } : read;
    setCandidate({ track, summary: trackSummary({ ...track, sport: track.sport ?? "run" }, track.id), origin, asks: track.sport === null, held: held !== undefined, points });
  };
  const pick = (next: Track["sport"]) => { if (candidate) { setSaveTrouble(null); setCandidate({ ...candidate, track: { ...candidate.track, sport: next } }); } };
  const closePreview = (reload: boolean) => {
    setCandidate(null); setSaveTrouble(null); setUnsureSave(false); if (reload) void loadList();
  };
  const onFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
    setImportError(null); setSaid(file.size > MAX_TRACK_BYTES ? "Reading the file…" : ""); const seq = ++fileSeq.current;
    const parsed = await parseTrackFile(file);
    if (!listSlot.isMounted() || !isCurrent(h) || seq !== fileSeq.current) return;
    if (!parsed.ok) { setSaid(""); setImportError(parsed.message); return; }
    openCandidate(parsed.track, "file", parsed.points);
  };
  // `drawnAgain`: the save was sent by an earlier screen, so the list here may be from before it: read it again.
  const took = (ans: TrackSaved | null, drawnAgain: boolean) => {
    savingRef.current = false;
    if (!listSlot.isMounted() || !isCurrent(h) || ans === null) return;
    setSaving(false);
    if (ans.state === "saved") {
      if (!drawnAgain) setList((held) => ({ state: "read",
        tracks: held.state === "read" ? upsertTrackSummary(held.tracks, ans.summary) : [ans.summary] }));
      closePreview(drawnAgain); setSaid(`${SPORT[ans.summary.sport]} route saved.`); return;
    }
    if (ans.state === "failed") setUnsureSave(true);
    setSaveTrouble(ans.state === "conflict" ? ans.reason : ans.state);
  };
  useEffect(() => {
    void left?.then((ans) => took(ans, true));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the save found when this screen was drawn.
  }, [left]);
  const onSave = async () => {
    const track = candidate?.track; if (savingRef.current || candidate?.origin !== "file" || !track?.sport) return;
    savingRef.current = true; setSaving(true); setSaveTrouble(null);
    took(await send(h, track), false);
  };
  const onSelectTrack = async (summary: TrackSummary) => {
    const req = detailSlot.begin(); setSaid(""); setSelected({ state: "reading", summary });
    const ans = await readTrack(h, summary.workoutId, { signal: req.signal }).catch(catchAcc<TrackRead>(h));
    if (!req.alive() || ans === null) return;
    setSelected(ans.state === "read"
      ? { state: "read", summary: trackSummary(ans.track, summary.workoutId), track: ans.track } : { state: ans.state, summary });
  };
  /** Null: gone. */
  const onDelete = async ({ workoutId, sport }: TrackSummary) => {
    setSaid("");
    const ans = await deleteTrack(h, workoutId).catch(catchAcc<TrackDeleted>(h));
    if (!listSlot.isMounted() || ans === null) return null;
    if (ans.state !== "deleted") return ans.state;
    setList((held) => held.state === "read" ? { state: "read", tracks: held.tracks.filter((t) => t.workoutId !== workoutId) } : held);
    // Another route can be open by now.
    setSelected((now) => (now?.summary.workoutId === workoutId ? null : now)); setSaid(`${SPORT[sport]} route deleted.`); return null;
  };
  useFocusOnStep(selected === null, () => (selected ? null : place.current));
  const st = saveTrouble ? SAVE_T[saveTrouble] : null, sport = candidate?.track.sport ?? null;
  const details = candidate && sport && <RouteDetails summary={{ ...candidate.summary, sport }} segments={candidate.track.segments} unit={unit} />;
  return (
    <Disclosure title="Private routes" heading={2} open={open} onOpenChange={toggle}><Stack>
      <Notice tone="neutral" title="Private to your account">
        Routes stay private to your account, draw locally with no map tiles, and are never cached on this device.</Notice>
      <StatusLine text={said} />
      {candidate ? <section aria-label="Import route preview" className="flex flex-col gap-3">
        <h3 ref={previewH} tabIndex={-1} className={H3_CLS}>
          {candidate.origin === "example" ? "Preview example route" : "Preview route"}</h3>
        {candidate.asks ? <>
          <Aside>{`${distanceText(candidate.summary.distanceM, unit)}, ${lengthText(durationMs(candidate.summary))}, ${recLabel(candidate.summary)}`}</Aside>
          <ChipGroup label="Was it a run or a ride? The file does not say.">{(["run", "ride"] as const).map((k) =>
            <Chip key={k} selected={sport === k} disabled={saving} onClick={() => pick(k)}>{SPORT[k]}</Chip>)}</ChipGroup>
          <DisclosurePanel id={`${fileInputId}-route`} open={sport !== null} keepMounted={false}>{details}</DisclosurePanel></> : details}
        {candidate.points !== undefined && <Aside>{`This is a long recording. The route keeps ${candidate.summary.pointCount.toLocaleString("en-US")} of its ${
          candidate.points.toLocaleString("en-US")} points, evenly spread.`}</Aside>}
        <Aside>{candidate.origin === "example"
          ? "Preview only. Example routes are not saved to your account. Import a route file to save a real route."
          : sport === null ? "Nothing is saved yet. Choose run or ride to see the route and save it."
          : candidate.held ? "This route is in your account already. Saving it again changes nothing."
          : "Nothing is saved yet. Check the route above, then choose Save to keep it in your account."}</Aside>
        {st && <Notice tone={st[0]} title={st[1]}
          action={st[3] ? { label: "Refresh list", onClick: () => closePreview(true), disabled: saving } : undefined}>{st[2]}</Notice>}
        <BtnRow>
          {candidate.origin === "file" && <Button ref={saveBtn} variant="secondary" status={saving ? "pending" : "idle"}
            disabled={saving || sport === null} onClick={() => { void onSave(); }}>Save</Button>}
          <Button variant="tertiary" disabled={saving} onClick={() => closePreview(unsureSave)}>
            {candidate.origin === "example" ? "Close preview" : "Cancel"}</Button></BtnRow>
      </section> : <div ref={place} tabIndex={-1} role="group" aria-label="Your routes" className="flex flex-col gap-3 outline-none">
        <SavedTracksView list={list} selected={selected} unit={unit} importError={importError}
        fileInputId={fileInputId} fileInputRef={fileInputRef} chooseFileBtn={chooseFileBtn}
        onRetryList={() => { place.current?.focus({ preventScroll: true }); void loadList(); }} onFileChange={onFileChange}
        onDismissImportError={() => { chooseFileBtn.current?.focus({ preventScroll: true }); setImportError(null); }}
        onPreviewExample={() => { fileSeq.current += 1; openCandidate(exampleTrack(), "example"); }}
        onSelectTrack={(s) => { void onSelectTrack(s); }} onCloseSelected={cancelDetail} onDelete={onDelete} /></div>}
    </Stack></Disclosure>);
}
function SavedTracksView({
  list, selected, unit, importError, fileInputId, fileInputRef, chooseFileBtn,
  onRetryList, onFileChange, onDismissImportError, onPreviewExample, onSelectTrack, onCloseSelected, onDelete,
}: {
  list: ListState; selected: SelectedState | null; unit: DistanceUnit; importError: string | null;
  fileInputId: string; fileInputRef: RefObject<HTMLInputElement | null>; chooseFileBtn: RefObject<HTMLButtonElement | null>;
  onRetryList: () => void; onFileChange: (e: ChangeEvent<HTMLInputElement>) => void; onDismissImportError: () => void;
  onPreviewExample: () => void; onSelectTrack: (s: TrackSummary) => void; onCloseSelected: () => void;
  onDelete: (s: TrackSummary) => Promise<keyof typeof DEL_T | null>;
}) {
  const savedH = useRef<HTMLHeadingElement>(null);
  const viewed = useRef<HTMLButtonElement>(null);
  if (list.state === "unread") return null;
  if (list.state === "reading") return <Aside>Reading your private routes…</Aside>;
  if (list.state !== "read") {
    const off = list.state === "offline";
    return <Notice tone={off ? "attention" : "error"} action={{ label: "Try again", onClick: onRetryList }}
      title={off ? "Private routes need a connection" : "Private routes couldn't be read"}>
      {off ? "Connect to view or save private routes." : "Try again in a moment."}</Notice>;
  }
  const se = selected && selected.state !== "reading" && selected.state !== "read" ? SEL_ERR[selected.state] : null;
  return <>
    <BtnRow>
      <input ref={fileInputRef} id={fileInputId} type="file" accept={ACCEPT}
        aria-label="Route file" className="sr-only" onChange={onFileChange} />
      <Button ref={chooseFileBtn} variant="secondary" onClick={() => fileInputRef.current?.click()}>Import route file</Button>
      <Button variant="tertiary" onClick={onPreviewExample}>Preview example route</Button></BtnRow>
    <Aside>GPX and TCX files work. Strava, Garmin, Coros, Komoot and many others can export one. The JSON file of the iPhone recorder works too. FIT files do not.</Aside>
    {importError !== null && <Notice tone="error" title="That file couldn't be previewed"
      onDismiss={onDismissImportError}>{importError}</Notice>}
    {list.tracks.length === 0 ? <Notice tone="neutral" title="No private routes yet">
      Import a route file to see it and save it, or open the example route.</Notice>
      : <ul className={LIST_CLS}>{list.tracks.map((s) => {
        const active = selected?.summary.workoutId === s.workoutId;
        const date = recLabel(s);
        return <li key={s.workoutId} className="flex flex-wrap items-center gap-2 py-2">
          <RowText title={`${SPORT[s.sport]} · ${distanceText(s.distanceM, unit)}`}
            meta={`${lengthText(durationMs(s))} · ${sourceName(s)} · ${date}`} />
          <Button ref={active ? viewed : undefined} variant={active ? "tertiary" : "secondary"} aria-pressed={active}
            aria-label={`Preview ${SPORT[s.sport]} route from ${date}`}
            onClick={() => onSelectTrack(s)}>{active ? "Viewing" : "Preview"}</Button>
        </li>;
      })}</ul>}
    {selected && <section aria-label="Saved route preview" className="flex flex-col gap-3 border-t border-hairline pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 ref={savedH} tabIndex={-1} className={H3_CLS}>Saved route preview</h3>
        <Button variant="ghost" onClick={() => { viewed.current?.focus({ preventScroll: true }); onCloseSelected(); }}>Close preview</Button></div>
      {selected.state === "reading" && <Aside>Loading route trace…</Aside>}
      {se && <Notice tone={se[0]} title={se[1]} action={{ label: se[3] ? "Try again" : "Refresh list",
        onClick: se[3] ? () => { savedH.current?.focus({ preventScroll: true }); onSelectTrack(selected.summary); } : () => { onCloseSelected(); onRetryList(); } }}>{se[2]}</Notice>}
      {selected.state === "read" && <RouteDetails summary={selected.summary} segments={selected.track.segments} unit={unit} />}
      {selected.state !== "not_found" && selected.state !== "reading" && <DeleteRoute key={selected.summary.workoutId} summary={selected.summary} onDelete={onDelete} />}
    </section>}
  </>;
}
/** Up to a half marathon in km the splits stand open. A long ride has a hundred of them. */
const OPEN_SPLITS = 22;
function Splits({ sport, segments, unit, per }: { sport: Track["sport"]; segments: Track["segments"]; unit: DistanceUnit; per: string }) {
  const splits = trackSplits(segments, METRES[unit]);
  if (splits.length < 2) return null; // One part says what the average says.
  const head = "pb-1 font-normal text-muted";
  return <Disclosure title="Splits" variant="row" size="sm" divider defaultOpen={splits.length <= OPEN_SPLITS}>
    <table className="w-full text-caption text-charcoal tabular-nums">
      <caption className="sr-only">Splits</caption>
      <thead><tr><th scope="col" className={`${head} text-left`}>{unit === "km" ? "Km" : "Mile"}</th>
        <th scope="col" className={`${head} text-right`}>{sport === "ride" ? `Speed, ${per}` : `Pace ${per}`}</th></tr></thead>
      <tbody>{splits.map(({ metres, ms, partial }, i) => <tr key={i} className="border-t border-hairline">
        <th scope="row" className="py-2 pr-3 text-left font-medium">{partial ? `Last ${distanceText(metres, unit)}, partial` : i + 1}</th>
        <td className="py-2 text-right">{pace(sport, metres, ms, unit)?.[0] ?? UNKNOWN}</td></tr>)}</tbody>
    </table></Disclosure>;
}
function RouteDetails({ summary: s, segments, unit }: { summary: TrackSummary; segments: Track["segments"]; unit: DistanceUnit }) {
  const went = pace(s.sport, s.distanceM, movingMs(segments), unit);
  return <Stack>
    <div className="well rounded-[16px] p-3"><RouteTrace segments={segments} label={`${SPORT[s.sport]} route trace, `
      + `${distanceText(s.distanceM, unit)}, ${lengthText(durationMs(s))}, ${sourceName(s)}, ${plural(s.segmentCount, "segment")}`} /></div>
    <dl className="m-0 flex flex-col divide-y divide-hairline">
      <Figure label="Sport" value={SPORT[s.sport]} /><Figure label="Distance" value={distanceText(s.distanceM, unit)} />
      {went && <Figure label={paceName(s.sport)} value={went.join(" ")} />}
      <Figure label="Duration" value={lengthText(durationMs(s))} /><Figure label="Source" value={sourceName(s)} />
      <Figure label="Recorded" value={recLabel(s)} /><Figure label="Segments" value={plural(s.segmentCount, "segment")} /></dl>
    {went && <Splits sport={s.sport} segments={segments} unit={unit} per={went[1]} />}
    {went && segments.length > 1 && <Aside>{`Pauses do not count in the ${s.sport === "ride" ? "speed" : "pace"}.`}</Aside>}</Stack>;
}
function DeleteRoute({ summary, onDelete }: { summary: TrackSummary; onDelete: (s: TrackSummary) => Promise<keyof typeof DEL_T | null> }) {
  const [trouble, setTrouble] = useState<keyof typeof DEL_T | null>(null);
  const [tone, title, text] = trouble ? DEL_T[trouble] : [];
  return <><AskFirst label="Delete route" title="Delete this route?" confirmLabel="Delete route" onConfirm={async () => { setTrouble(null); setTrouble(await onDelete(summary)); }}>
    {`Its map and every GPS point are deleted from your account. The ${summary.sport} stays in your history with its time and distance. If you shared this route, that card is deleted too and nobody can open it. The only way back is to import its file again.`}</AskFirst>
    {title && <Notice tone={tone} title={title}>{text}</Notice>}</>;
}
