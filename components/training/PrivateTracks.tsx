"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { AccountChanged, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { dayText, distanceText, lengthText, timeText } from "@/lib/training/figures";
import { exampleTrack, trackSummary, type Track, type TrackSummary } from "@/lib/training/track";
import {
  parseTrackFile,
  readTrack,
  readTracks,
  saveTrack,
  upsertTrackSummary,
  type TrackConflictReason,
  type TrackRead,
  type TrackSaved,
  type TracksRead,
} from "@/lib/training/tracks-client";
import RouteTrace from "./RouteTrace";
import { preferredDistance } from "./units";

type ListState = TracksRead | { state: "unread" | "reading" };

type Candidate = {
  track: Track;
  summary: TrackSummary;
  origin: "file" | "example";
};

type SaveTrouble =
  | Exclude<TrackSaved["state"], "saved" | "conflict">
  | TrackConflictReason;

type SelectedState =
  | { state: "reading"; summary: TrackSummary }
  | { state: "read"; summary: TrackSummary; track: Track }
  | { state: "offline" | "not_found" | "failed"; summary: TrackSummary };

const SPORT_LABEL: Record<Track["sport"], string> = {
  run: "Run",
  ride: "Ride",
};

const SOURCE_LABEL: Record<Track["source"], string> = {
  healthkit: "Apple Health",
  recorder: "Recorder",
};

const SAVE_TROUBLE: Record<SaveTrouble, { tone: "attention" | "error"; title: string; body: string; refresh?: boolean }> = {
  offline: {
    tone: "attention",
    title: "Saving a route needs a connection",
    body: "Your preview is still here. Save again when you are back online.",
  },
  healthkit_source_missing: {
    tone: "attention",
    title: "Apple Health source needed",
    body: "The sample watch is missing. Run the local prototype setup again after demo sign-in. Nothing was saved.",
  },
  healthkit_source_ambiguous: {
    tone: "attention",
    title: "More than one Apple Health source is active",
    body: "Keep one active Apple Health source connected before saving this route. Nothing was saved.",
  },
  source_conflict: {
    tone: "error",
    title: "This route conflicts with your connected source",
    body: "Nothing was overwritten. Check your connected source and saved routes.",
    refresh: true,
  },
  workout_deleted: {
    tone: "attention",
    title: "This workout was deleted",
    body: "A deleted workout cannot be restored by saving this route again. Nothing was saved.",
    refresh: true,
  },
  workout_ambiguous: {
    tone: "attention",
    title: "More than one Apple Health workout matches",
    body: "This route couldn't be matched to a single Apple Health workout. Nothing was saved.",
    refresh: true,
  },
  workout_mismatch: {
    tone: "attention",
    title: "This route doesn't match the existing Apple Health workout",
    body: "Nothing was overwritten. Check the saved activity before trying again.",
    refresh: true,
  },
  track_conflict: {
    tone: "attention",
    title: "A different route is already saved for this activity",
    body: "Nothing was overwritten. Refresh the list to check what is saved.",
    refresh: true,
  },
  workout_conflict: {
    tone: "attention",
    title: "Another workout is already saved for this recording",
    body: "Nothing was overwritten. Refresh the list to check what is saved.",
    refresh: true,
  },
  conflict: {
    tone: "attention",
    title: "Your account already holds a different route for this activity",
    body: "Nothing was overwritten. Refresh the list to check what is saved.",
    refresh: true,
  },
  too_large: {
    tone: "error",
    title: "This route is larger than the 2 MiB limit",
    body: "Choose a smaller sample file. Nothing was saved.",
  },
  invalid: {
    tone: "error",
    title: "This route file was not accepted",
    body: "Check that the sample matches the private route format. Nothing was saved.",
  },
  failed: {
    tone: "error",
    title: "We couldn't confirm that this route was saved",
    body: "Your preview is still here. You can try saving again without creating a second route.",
  },
};

function durationMsOf(summary: Pick<TrackSummary, "start" | "end">): number {
  const ms = Date.parse(summary.end) - Date.parse(summary.start);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function recordedLabel(summary: Pick<TrackSummary, "start" | "tz">): string {
  try {
    return `${dayText(summary.start, summary.tz)}, ${timeText(summary.start, summary.tz)}`;
  } catch {
    return `${dayText(summary.start, "UTC")}, ${timeText(summary.start, "UTC")}`;
  }
}

function traceAriaLabel(summary: TrackSummary, unit: DistanceUnit): string {
  const segments = `${summary.segmentCount} ${summary.segmentCount === 1 ? "segment" : "segments"}`;
  return `${SPORT_LABEL[summary.sport]} route trace, ${distanceText(summary.distanceM, unit)}, `
    + `${lengthText(durationMsOf(summary))}, ${SOURCE_LABEL[summary.source]}, ${segments}`;
}

/**
 * Private routes (local demo only): on-demand summary list, local SVG preview for imported sample
 * JSON files or the built-in example before explicit saving, and on-demand detail preview for saved
 * routes. Keeps no cache across accounts or opens; unmounts immediately when the account changes.
 */
export default function PrivateTracks({ h }: { h: AccountHandle }) {
  const here = useSyncExternalStore(onAccountGone, () => isCurrent(h), () => true);
  return here ? <TracksPanel key={`${h.userId}:${h.epoch}`} h={h} /> : null;
}

function TracksPanel({ h }: { h: AccountHandle }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ListState>({ state: "unread" });
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveTrouble, setSaveTrouble] = useState<SaveTrouble | null>(null);
  const [unsureSave, setUnsureSave] = useState(false);
  const [selected, setSelected] = useState<SelectedState | null>(null);
  const [said, setSaid] = useState("");

  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chooseFileButtonRef = useRef<HTMLButtonElement>(null);
  const previewHeadingRef = useRef<HTMLHeadingElement>(null);
  const wasPreviewing = useRef(false);

  const mounted = useRef(true);
  const listSeq = useRef(0);
  const listCtrl = useRef<AbortController | null>(null);
  const detailSeq = useRef(0);
  const detailCtrl = useRef<AbortController | null>(null);
  const fileSeq = useRef(0);
  const savingRef = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      listCtrl.current?.abort();
      detailCtrl.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (candidate !== null) {
      previewHeadingRef.current?.focus();
    } else if (wasPreviewing.current) {
      chooseFileButtonRef.current?.focus();
    }
    wasPreviewing.current = candidate !== null;
  }, [candidate]);

  const unit = preferredDistance(h);

  const cancelDetail = () => {
    detailSeq.current += 1;
    detailCtrl.current?.abort();
    detailCtrl.current = null;
    setSelected(null);
  };

  const loadList = async () => {
    listCtrl.current?.abort();
    const ctrl = new AbortController();
    listCtrl.current = ctrl;
    const seq = ++listSeq.current;
    setList({ state: "reading" });
    const next = await readTracks(h, { signal: ctrl.signal }).catch((e): TracksRead | null => {
      if (e instanceof AccountChanged) return isCurrent(h) ? { state: "failed" } : null;
      return { state: "failed" };
    });
    if (!mounted.current || !isCurrent(h) || seq !== listSeq.current || next === null) return;
    setList(next);
  };

  const toggle = (next: boolean) => {
    setOpen(next);
    if (!next) {
      listCtrl.current?.abort();
      if (candidate === null) cancelDetail();
      return;
    }
    if (candidate === null) {
      setSaid("");
      setImportError(null);
      cancelDetail();
      void loadList();
    }
  };

  const openCandidate = (track: Track, origin: Candidate["origin"]) => {
    cancelDetail();
    setImportError(null);
    setSaveTrouble(null);
    setUnsureSave(false);
    setSaid("");
    setCandidate({ track, summary: trackSummary(track, track.id), origin });
  };

  const onPreviewExample = () => {
    fileSeq.current += 1;
    openCandidate(exampleTrack(), "example");
  };

  const onFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportError(null);
    setSaid("");
    const seq = ++fileSeq.current;
    const parsed = await parseTrackFile(file);
    if (!mounted.current || !isCurrent(h) || seq !== fileSeq.current) return;
    if (!parsed.ok) {
      setImportError(parsed.message);
      return;
    }
    openCandidate(parsed.track, "file");
  };

  const closePreview = (reload: boolean) => {
    setCandidate(null);
    setSaveTrouble(null);
    setUnsureSave(false);
    if (reload) void loadList();
  };

  const onSave = async () => {
    if (savingRef.current || candidate === null) return;
    savingRef.current = true;
    setSaving(true);
    setSaveTrouble(null);
    const track = candidate.track;
    const answer = await saveTrack(h, track).catch((e): TrackSaved | null => {
      if (e instanceof AccountChanged) return isCurrent(h) ? { state: "failed" } : null;
      return { state: "failed" };
    });
    if (!mounted.current || !isCurrent(h) || answer === null) {
      savingRef.current = false;
      return;
    }
    savingRef.current = false;
    setSaving(false);
    if (answer.state === "saved") {
      setList((held) => (
        held.state === "read"
          ? { state: "read", tracks: upsertTrackSummary(held.tracks, answer.summary) }
          : { state: "read", tracks: [answer.summary] }
      ));
      setCandidate(null);
      setSaveTrouble(null);
      setUnsureSave(false);
      setSaid(`${SPORT_LABEL[answer.summary.sport]} route saved.`);
      return;
    }
    if (answer.state === "failed") setUnsureSave(true);
    setSaveTrouble(answer.state === "conflict" ? answer.reason : answer.state);
  };

  const onSelectTrack = async (summary: TrackSummary) => {
    detailCtrl.current?.abort();
    const ctrl = new AbortController();
    detailCtrl.current = ctrl;
    const seq = ++detailSeq.current;
    setSaid("");
    setSelected({ state: "reading", summary });
    const answer = await readTrack(h, summary.workoutId, { signal: ctrl.signal }).catch((e): TrackRead | null => {
      if (e instanceof AccountChanged) return isCurrent(h) ? { state: "failed" } : null;
      return { state: "failed" };
    });
    if (!mounted.current || !isCurrent(h) || seq !== detailSeq.current || answer === null) return;
    if (answer.state === "read") {
      setSelected({
        state: "read",
        summary: trackSummary(answer.track, summary.workoutId),
        track: answer.track,
      });
      return;
    }
    setSelected({ state: answer.state, summary });
  };

  return (
    <Disclosure title="Private routes" heading={2} open={open} onOpenChange={toggle}>
      <div className="flex flex-col gap-3">
        <Notice tone="attention" title="Shared local demo">
          This local demo is shared. Use sample files only, not personal routes.
        </Notice>
        <p role="status" className={said === "" ? "sr-only" : "m-0 text-caption text-muted"}>{said}</p>

        {candidate !== null ? (
          <section aria-label="Import route preview" className="flex flex-col gap-3">
            <h3 ref={previewHeadingRef} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">
              {candidate.origin === "example" ? "Preview example route" : "Preview sample route"}
            </h3>
            <RouteDetails summary={candidate.summary} segments={candidate.track.segments} unit={unit} />
            <p className="m-0 text-caption text-muted">
              Nothing is saved yet. Check the route above, then choose Save to keep it in this demo account.
            </p>
            {saveTrouble !== null && (
              <Notice
                tone={SAVE_TROUBLE[saveTrouble].tone}
                title={SAVE_TROUBLE[saveTrouble].title}
                action={SAVE_TROUBLE[saveTrouble].refresh
                  ? { label: "Refresh list", onClick: () => closePreview(true), disabled: saving }
                  : undefined}
              >
                {SAVE_TROUBLE[saveTrouble].body}
              </Notice>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" status={saving ? "pending" : "idle"} disabled={saving}
                onClick={() => { void onSave(); }}>Save</Button>
              <Button variant="tertiary" disabled={saving}
                onClick={() => closePreview(unsureSave)}>Cancel</Button>
            </div>
          </section>
        ) : (
          <SavedTracksView
            list={list}
            selected={selected}
            unit={unit}
            importError={importError}
            fileInputId={fileInputId}
            fileInputRef={fileInputRef}
            chooseFileButtonRef={chooseFileButtonRef}
            onRetryList={() => { void loadList(); }}
            onFileChange={onFileChange}
            onDismissImportError={() => setImportError(null)}
            onPreviewExample={onPreviewExample}
            onSelectTrack={(summary) => { void onSelectTrack(summary); }}
            onCloseSelected={cancelDetail}
          />
        )}
      </div>
    </Disclosure>
  );
}

function SavedTracksView({
  list,
  selected,
  unit,
  importError,
  fileInputId,
  fileInputRef,
  chooseFileButtonRef,
  onRetryList,
  onFileChange,
  onDismissImportError,
  onPreviewExample,
  onSelectTrack,
  onCloseSelected,
}: {
  list: ListState;
  selected: SelectedState | null;
  unit: DistanceUnit;
  importError: string | null;
  fileInputId: string;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  chooseFileButtonRef: React.RefObject<HTMLButtonElement | null>;
  onRetryList: () => void;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onDismissImportError: () => void;
  onPreviewExample: () => void;
  onSelectTrack: (summary: TrackSummary) => void;
  onCloseSelected: () => void;
}) {
  if (list.state === "unread") return null;
  if (list.state === "reading") {
    return <p className="m-0 text-caption text-muted">Reading your private routes…</p>;
  }
  if (list.state !== "read") {
    return (
      <Notice
        tone={list.state === "offline" ? "attention" : "error"}
        title={list.state === "offline" ? "Private routes need a connection" : "Private routes couldn't be read"}
        action={{ label: "Try again", onClick: onRetryList }}
      >
        {list.state === "offline"
          ? "Connect to view or save sample routes."
          : "Try again in a moment."}
      </Notice>
    );
  }

  return <>
    <div className="flex flex-wrap gap-2">
      <input
        ref={fileInputRef}
        id={fileInputId}
        type="file"
        accept=".json,application/json"
        aria-label="Import sample JSON file"
        className="sr-only"
        onChange={onFileChange}
      />
      <Button ref={chooseFileButtonRef} variant="secondary" onClick={() => fileInputRef.current?.click()}>
        Import sample JSON
      </Button>
      <Button variant="tertiary" onClick={onPreviewExample}>
        Preview example route
      </Button>
    </div>

    {importError !== null && (
      <Notice tone="error" title="That file couldn't be previewed" onDismiss={onDismissImportError}>
        {importError}
      </Notice>
    )}

    {list.tracks.length === 0 ? (
      <Notice tone="neutral" title="No private routes yet">
        Import a synthetic JSON file or open the example route to preview before saving.
      </Notice>
    ) : (
      <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
        {list.tracks.map((summary) => {
          const active = selected?.summary.workoutId === summary.workoutId;
          const date = recordedLabel(summary);
          const sport = SPORT_LABEL[summary.sport];
          const distance = distanceText(summary.distanceM, unit);
          const duration = lengthText(durationMsOf(summary));
          const source = SOURCE_LABEL[summary.source];
          return (
            <li key={summary.workoutId} className="flex flex-wrap items-center gap-2 py-2">
              <div className="flex min-w-0 flex-1 basis-40 flex-col gap-0.5">
                <span className="break-words text-body font-semibold text-charcoal">
                  {`${sport} · ${distance}`}
                </span>
                <span className="break-words text-caption text-muted">
                  {`${duration} · ${source} · ${date}`}
                </span>
              </div>
              <Button
                variant={active ? "tertiary" : "secondary"}
                aria-pressed={active}
                aria-label={`Preview ${sport} route from ${date}`}
                onClick={() => onSelectTrack(summary)}
              >
                {active ? "Viewing" : "Preview"}
              </Button>
            </li>
          );
        })}
      </ul>
    )}

    {selected !== null && (
      <SelectedRoutePreview
        selected={selected}
        unit={unit}
        onRetry={() => onSelectTrack(selected.summary)}
        onRefreshList={() => { onCloseSelected(); onRetryList(); }}
        onClose={onCloseSelected}
      />
    )}
  </>;
}

function SelectedRoutePreview({
  selected,
  unit,
  onRetry,
  onRefreshList,
  onClose,
}: {
  selected: SelectedState;
  unit: DistanceUnit;
  onRetry: () => void;
  onRefreshList: () => void;
  onClose: () => void;
}) {
  return (
    <section aria-label="Saved route preview" className="flex flex-col gap-3 border-t border-hairline pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-body font-semibold text-charcoal">Saved route preview</h3>
        <Button variant="ghost" onClick={onClose}>Close preview</Button>
      </div>
      {selected.state === "reading" && (
        <p className="m-0 text-caption text-muted">Loading route trace…</p>
      )}
      {selected.state === "offline" && (
        <Notice
          tone="attention"
          title="This route needs a connection"
          action={{ label: "Try again", onClick: onRetry }}
        >
          Connect to load this route preview.
        </Notice>
      )}
      {selected.state === "not_found" && (
        <Notice
          tone="attention"
          title="That route is no longer in your account"
          action={{ label: "Refresh list", onClick: onRefreshList }}
        >
          Refresh the list to see what is saved now.
        </Notice>
      )}
      {selected.state === "failed" && (
        <Notice
          tone="error"
          title="This route couldn't be loaded"
          action={{ label: "Try again", onClick: onRetry }}
        >
          Try again in a moment.
        </Notice>
      )}
      {selected.state === "read" && (
        <RouteDetails summary={selected.summary} segments={selected.track.segments} unit={unit} />
      )}
    </section>
  );
}

function RouteDetails({
  summary,
  segments,
  unit,
}: {
  summary: TrackSummary;
  segments: Track["segments"];
  unit: DistanceUnit;
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="well rounded-[16px] p-3">
        <RouteTrace segments={segments} label={traceAriaLabel(summary, unit)} />
      </div>
      <dl className="m-0 flex flex-col divide-y divide-hairline">
        <Figure label="Sport" value={SPORT_LABEL[summary.sport]} />
        <Figure label="Distance" value={distanceText(summary.distanceM, unit)} />
        <Figure label="Duration" value={lengthText(durationMsOf(summary))} />
        <Figure label="Source" value={SOURCE_LABEL[summary.source]} />
        <Figure label="Recorded" value={recordedLabel(summary)} />
        <Figure
          label="Segments"
          value={`${summary.segmentCount} ${summary.segmentCount === 1 ? "segment" : "segments"}`}
        />
      </dl>
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 py-2">
      <dt className="text-caption text-muted">{label}</dt>
      <dd className="m-0 break-words text-right text-body text-charcoal">{value}</dd>
    </div>
  );
}
