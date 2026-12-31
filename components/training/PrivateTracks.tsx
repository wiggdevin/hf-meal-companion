"use client";
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type RefObject } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, distanceText, lengthText, timeText } from "@/lib/training/figures";
import { keepDraft, readDraft } from "@/lib/training/kept-drafts";
import { exampleTrack, trackSummary, type Track, type TrackSummary } from "@/lib/training/track";
import { deleteTrack, parseTrackFile, readTrack, readTracks, saveTrack, upsertTrackSummary, type TrackConflictReason, type TrackDeleted, type TrackRead,
  type TrackSaved, type TracksRead } from "@/lib/training/tracks-client";
import AskFirst from "./AskFirst";
import { focusAfter } from "./place";
import RouteTrace from "./RouteTrace";
import { AccountGate, Aside, BtnRow, Figure, H3_CLS, LIST_CLS, plural, preferredDistance, RowText, Stack, StatusLine, useAbortSlot,
  useFocusOnStep, useFocusSwap } from "./ui";

type ListState = TracksRead | { state: "unread" | "reading" };
type Candidate = { track: Track; summary: TrackSummary; origin: "file" | "example" };
type SaveTrouble = Exclude<TrackSaved["state"], "saved" | "conflict"> | TrackConflictReason;
type SelectedState = { state: "read"; summary: TrackSummary; track: Track }
  | { state: "reading" | "offline" | "not_found" | "failed"; summary: TrackSummary };
type Row = readonly ["attention" | "error", string, string, boolean?];
const SPORT: Record<Track["sport"], string> = { run: "Run", ride: "Ride" };
const SOURCE: Record<Track["source"], string> = { healthkit: "Apple Health", recorder: "Recorder" };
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
  try { return `${dayText(s.start, s.tz)}, ${timeText(s.start, s.tz)}`; }
  catch { return `${dayText(s.start, "UTC")}, ${timeText(s.start, "UTC")}`; }
};
const catchAcc = <T extends { state: string }>(h: AccountHandle) => (e: unknown): T | null =>
  e instanceof AccountChanged && !isCurrent(h) ? null : ({ state: "failed" } as T);
/** Saves not answered yet, by the previewed route, so a screen drawn again can wait for the one already sent. */
const sending = new WeakMap<Track, Promise<TrackSaved | null>>();
function send(h: AccountHandle, track: Track) {
  const sent = saveTrack(h, track).catch(catchAcc<TrackSaved>(h)).then((ans) => {
    sending.delete(track);
    // Saved after its screen was left: the preview must not come back as if it were not.
    if (ans?.state === "saved" && readDraft<Candidate>(h, "route")?.track === track) keepDraft(h, "route", null);
    return ans;
  });
  sending.set(track, sent);
  return sent;
}
/** Private routes (JADOS 05b): on-demand list, local SVG preview for imported JSON or example, uncached across accounts. */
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
  const openCandidate = (track: Track, origin: Candidate["origin"]) => {
    cancelDetail(); setImportError(null); setSaveTrouble(null); setUnsureSave(false); setSaid("");
    setCandidate({ track, summary: trackSummary(track, track.id), origin });
  };
  const closePreview = (reload: boolean) => {
    setCandidate(null); setSaveTrouble(null); setUnsureSave(false); if (reload) void loadList();
  };
  const onFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
    setImportError(null); setSaid(""); const seq = ++fileSeq.current;
    const parsed = await parseTrackFile(file);
    if (!listSlot.isMounted() || !isCurrent(h) || seq !== fileSeq.current) return;
    if (!parsed.ok) { setImportError(parsed.message); return; }
    openCandidate(parsed.track, "file");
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
    if (savingRef.current || !candidate || candidate.origin === "example") return;
    savingRef.current = true; setSaving(true); setSaveTrouble(null);
    took(await send(h, candidate.track), false);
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
  const st = saveTrouble ? SAVE_T[saveTrouble] : null;
  return (
    <Disclosure title="Private routes" heading={2} open={open} onOpenChange={toggle}><Stack>
      <Notice tone="neutral" title="Private to your account">
        Routes stay private to your account, draw locally with no map tiles, and are never cached on this device.</Notice>
      <StatusLine text={said} />
      {candidate ? <section aria-label="Import route preview" className="flex flex-col gap-3">
        <h3 ref={previewH} tabIndex={-1} className={H3_CLS}>
          {candidate.origin === "example" ? "Preview example route" : "Preview route"}</h3>
        <RouteDetails summary={candidate.summary} segments={candidate.track.segments} unit={unit} />
        <Aside>{candidate.origin === "example"
          ? "Preview only. Example routes are not saved to your account. Import a route JSON file to save a real route."
          : "Nothing is saved yet. Check the route above, then choose Save to keep it in your account."}</Aside>
        {st && <Notice tone={st[0]} title={st[1]}
          action={st[3] ? { label: "Refresh list", onClick: () => closePreview(true), disabled: saving } : undefined}>{st[2]}</Notice>}
        <BtnRow>
          {candidate.origin === "file" && <Button ref={saveBtn} variant="secondary" status={saving ? "pending" : "idle"}
            disabled={saving} onClick={() => { void onSave(); }}>Save</Button>}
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
      <input ref={fileInputRef} id={fileInputId} type="file" accept=".json,application/json"
        aria-label="Import route JSON file" className="sr-only" onChange={onFileChange} />
      <Button ref={chooseFileBtn} variant="secondary" onClick={() => fileInputRef.current?.click()}>Import route JSON</Button>
      <Button variant="tertiary" onClick={onPreviewExample}>Preview example route</Button></BtnRow>
    {importError !== null && <Notice tone="error" title="That file couldn't be previewed"
      onDismiss={onDismissImportError}>{importError}</Notice>}
    {list.tracks.length === 0 ? <Notice tone="neutral" title="No private routes yet">
      Import a route JSON file to preview and save, or open the example route for a preview.</Notice>
      : <ul className={LIST_CLS}>{list.tracks.map((s) => {
        const active = selected?.summary.workoutId === s.workoutId;
        const date = recLabel(s);
        return <li key={s.workoutId} className="flex flex-wrap items-center gap-2 py-2">
          <RowText title={`${SPORT[s.sport]} · ${distanceText(s.distanceM, unit)}`}
            meta={`${lengthText(durationMs(s))} · ${SOURCE[s.source]} · ${date}`} />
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
const RouteDetails = ({ summary: s, segments, unit }: { summary: TrackSummary; segments: Track["segments"]; unit: DistanceUnit }) => (
  <Stack>
    <div className="well rounded-[16px] p-3"><RouteTrace segments={segments} label={`${SPORT[s.sport]} route trace, `
      + `${distanceText(s.distanceM, unit)}, ${lengthText(durationMs(s))}, ${SOURCE[s.source]}, ${plural(s.segmentCount, "segment")}`} /></div>
    <dl className="m-0 flex flex-col divide-y divide-hairline">
      <Figure label="Sport" value={SPORT[s.sport]} /><Figure label="Distance" value={distanceText(s.distanceM, unit)} />
      <Figure label="Duration" value={lengthText(durationMs(s))} /><Figure label="Source" value={SOURCE[s.source]} />
      <Figure label="Recorded" value={recLabel(s)} /><Figure label="Segments" value={plural(s.segmentCount, "segment")} /></dl></Stack>);
function DeleteRoute({ summary, onDelete }: { summary: TrackSummary; onDelete: (s: TrackSummary) => Promise<keyof typeof DEL_T | null> }) {
  const [trouble, setTrouble] = useState<keyof typeof DEL_T | null>(null);
  const [tone, title, text] = trouble ? DEL_T[trouble] : [];
  return <><AskFirst label="Delete route" title="Delete this route?" confirmLabel="Delete route" onConfirm={async () => { setTrouble(null); setTrouble(await onDelete(summary)); }}>
    {`Its map and every GPS point are deleted from your account. The ${summary.sport} stays in your history with its time and distance. If you shared this route, that card is deleted too and nobody can open it. The only way back is to import its file again.`}</AskFirst>
    {title && <Notice tone={tone} title={title}>{text}</Notice>}</>;
}
