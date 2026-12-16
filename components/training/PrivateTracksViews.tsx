"use client";

import type { ChangeEvent, RefObject } from "react";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import type { DistanceUnit } from "@/lib/training/device-prefs";
import { distanceText, lengthText } from "@/lib/training/figures";
import type { Track, TrackSummary } from "@/lib/training/track";
import {
  durationMsOf,
  recordedLabel,
  SOURCE_LABEL,
  SPORT_LABEL,
  traceAriaLabel,
  type ListState,
  type SelectedState,
} from "./private-tracks-copy";
import RouteTrace from "./RouteTrace";

export function SavedTracksView({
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
  fileInputRef: RefObject<HTMLInputElement | null>;
  chooseFileButtonRef: RefObject<HTMLButtonElement | null>;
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
          ? "Connect to view or save private routes."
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
        aria-label="Import route JSON file"
        className="sr-only"
        onChange={onFileChange}
      />
      <Button ref={chooseFileButtonRef} variant="secondary" onClick={() => fileInputRef.current?.click()}>
        Import route JSON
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
        Import a route JSON file to preview and save, or open the example route for a preview.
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

export function RouteDetails({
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
