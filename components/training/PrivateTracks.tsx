"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent } from "react";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { AccountChanged, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { exampleTrack, trackSummary, type Track, type TrackSummary } from "@/lib/training/track";
import {
  parseTrackFile,
  readTrack,
  readTracks,
  saveTrack,
  upsertTrackSummary,
  type TrackRead,
  type TrackSaved,
  type TracksRead,
} from "@/lib/training/tracks-client";
import {
  SAVE_TROUBLE,
  SPORT_LABEL,
  type Candidate,
  type ListState,
  type SaveTrouble,
  type SelectedState,
} from "./private-tracks-copy";
import { RouteDetails, SavedTracksView } from "./PrivateTracksViews";
import { preferredDistance } from "./units";

/**
 * Private routes (JADOS 05b): on-demand summary list, local SVG preview for imported route
 * JSON files before explicit saving, read-only preview for the built-in example, and on-demand
 * detail preview for saved routes. Keeps no cache across accounts or opens; unmounts immediately
 * when the account changes.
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
    if (savingRef.current || candidate === null || candidate.origin === "example") return;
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
        <Notice tone="neutral" title="Private to your account">
          Routes stay private to your account, draw locally with no map tiles, and are never cached on this device.
        </Notice>
        <p role="status" className={said === "" ? "sr-only" : "m-0 text-caption text-muted"}>{said}</p>

        {candidate !== null ? (
          <section aria-label="Import route preview" className="flex flex-col gap-3">
            <h3 ref={previewHeadingRef} tabIndex={-1} className="m-0 text-body font-semibold text-charcoal outline-none">
              {candidate.origin === "example" ? "Preview example route" : "Preview route"}
            </h3>
            <RouteDetails summary={candidate.summary} segments={candidate.track.segments} unit={unit} />
            <p className="m-0 text-caption text-muted">
              {candidate.origin === "example"
                ? "Preview only. Example routes are not saved to your account. Import a route JSON file to save a real route."
                : "Nothing is saved yet. Check the route above, then choose Save to keep it in your account."}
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
              {candidate.origin === "file" && (
                <Button variant="secondary" status={saving ? "pending" : "idle"} disabled={saving}
                  onClick={() => { void onSave(); }}>Save</Button>
              )}
              <Button variant="tertiary" disabled={saving}
                onClick={() => closePreview(unsureSave)}>
                {candidate.origin === "example" ? "Close preview" : "Cancel"}
              </Button>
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
