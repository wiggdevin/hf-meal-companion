"use client";

import { useEffect, useRef, useState } from "react";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import { AccountChanged, isCurrent, type AccountHandle } from "@/lib/device/account";
import { dayText, timeText } from "@/lib/training/figures";
import {
  ImportLinkError, importModalityLabel, linkWatchImport, readSessionImportLink, unlinkWatchImport,
  type SessionImportLinkState, type WatchImportItem,
} from "@/lib/training/import-link-client";
import type { TrainingSession } from "@/lib/training/schema";
import { useOnline } from "@/lib/use-online";

const OFFLINE_LINK = "Linking a watch workout needs a connection.";
const OFFLINE_UNLINK = "Unlinking a watch workout needs a connection.";

function importWhen(item: WatchImportItem, session: TrainingSession): string {
  const sameDay = dayText(item.start, item.tz) === dayText(session.startedAt, session.tz);
  return sameDay
    ? timeText(item.start, item.tz)
    : `${dayText(item.start, item.tz)}, ${timeText(item.start, item.tz)}`;
}

function errorWords(e: unknown, action: "load" | "link" | "unlink"): string {
  if (e instanceof ImportLinkError) {
    if (e.code === "import_already_linked") return "That watch workout is already linked to another session.";
    if (e.code === "session_already_linked") return "This session is already linked to another watch workout.";
    if (e.code === "session_not_finished") return "Only a finished session can link to a watch workout.";
    if (e.code === "workout_not_found") return "That watch workout is no longer available.";
    if (e.code === "not_an_import") return "Only an imported watch workout can be linked.";
    if (e.code === "unavailable") return "Watch workout linking is not available right now.";
    return e.message;
  }
  if (action === "link") return OFFLINE_LINK;
  if (action === "unlink") return OFFLINE_UNLINK;
  return "Couldn't check watch workouts. Needs a connection.";
}

/**
 * Quiet row on a finished session's review to explicitly link or unlink one same-account watch
 * workout within a day of the session. Always online-only: never queues offline.
 */
export default function ImportLinkRow({ h, session, synced, refreshKey = 0 }: {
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

  useEffect(() => {
    if (!online || !synced) return;
    let active = true;
    readSessionImportLink(h, session.id).then(
      (next) => {
        if (!active || !isCurrent(h)) return;
        setLoadError(null);
        setState(next);
      },
      (e: unknown) => {
        if (!active || e instanceof AccountChanged || !isCurrent(h)) return;
        setLoadError(errorWords(e, "load"));
      },
    );
    return () => { active = false; };
  }, [h, session.id, online, synced, reloadCount, refreshKey]);

  const requestIdFor = (action: "link" | "unlink", workoutId: string): string => {
    const key = `${action}:${workoutId}`;
    if (pendingReq.current?.key === key) return pendingReq.current.id;
    const id = crypto.randomUUID();
    pendingReq.current = { key, id };
    return id;
  };

  const runAction = async (action: "link" | "unlink", item: WatchImportItem) => {
    setActionError(null);
    if (!online) {
      setActionError(action === "link" ? OFFLINE_LINK : OFFLINE_UNLINK);
      return;
    }
    if (!synced) {
      setActionError("Wait for this session to finish saving to your account.");
      return;
    }
    const requestId = requestIdFor(action, item.id);
    setBusy(item.id);
    try {
      const next = action === "link"
        ? await linkWatchImport(h, session.id, item.id, requestId)
        : await unlinkWatchImport(h, session.id, item.id, requestId);
      if (!isCurrent(h)) return;
      pendingReq.current = null;
      setLoadError(null);
      setState({ linked: next.linked, candidates: next.candidates });
      if (action === "link") setOpen(false);
    } catch (e) {
      if (e instanceof AccountChanged || !isCurrent(h)) return;
      if (e instanceof ImportLinkError && [404, 409, 422].includes(e.status)) pendingReq.current = null;
      setActionError(errorWords(e, action));
    } finally {
      if (isCurrent(h)) setBusy(null);
    }
  };

  const retryLoad = () => {
    setLoadError(null);
    setReloadCount((n) => n + 1);
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    setActionError(null);
    if (next && online && synced) setReloadCount((n) => n + 1);
  };

  if (state?.linked) {
    const { linked } = state;
    return <AutoHeight className="border-t border-hairline pt-3">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="m-0 text-caption text-muted">Linked watch workout</p>
            <p className="m-0 break-words text-body text-charcoal">
              {importModalityLabel(linked.modality)} · {linked.minutes} min
            </p>
            <p className="m-0 text-caption text-muted">{importWhen(linked, session)}</p>
          </div>
          <Button variant="secondary" disabled={busy !== null} onClick={() => { void runAction("unlink", linked); }}>
            Unlink
          </Button>
        </div>
        {!online && !actionError && <p className="m-0 text-caption text-muted">{OFFLINE_UNLINK}</p>}
        {actionError && <p role="alert" className="m-0 text-caption text-alert">{actionError}</p>}
      </div>
    </AutoHeight>;
  }

  const candidates = state?.candidates ?? [];
  return <Disclosure variant="row" size="sm" divider title="Link a watch workout"
    open={open} onOpenChange={handleOpenChange} keepMounted={false}>
    <AutoHeight className="flex flex-col gap-2 pt-1">
      {!online ? (
        <p className="m-0 text-caption text-muted">{OFFLINE_LINK}</p>
      ) : !synced ? (
        <p className="m-0 text-caption text-muted">Waiting for this session to finish saving to your account.</p>
      ) : loadError ? (
        <Notice tone="error" title={loadError} action={{ label: "Try again", onClick: retryLoad }} />
      ) : state === null ? (
        <p className="m-0 text-caption text-muted">Checking watch workouts…</p>
      ) : candidates.length === 0 ? (
        <p className="m-0 text-caption text-muted">No unlinked watch workouts within a day of this session.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-hairline p-0">
          {candidates.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="m-0 break-words text-body text-charcoal">
                  {importModalityLabel(item.modality)} · {item.minutes} min
                </p>
                <p className="m-0 text-caption text-muted">{importWhen(item, session)}</p>
              </div>
              <Button variant="secondary" disabled={busy !== null} onClick={() => { void runAction("link", item); }}
                aria-label={`Link ${importModalityLabel(item.modality)}, ${item.minutes} min, ${importWhen(item, session)}`}>
                Link
              </Button>
            </li>
          ))}
        </ul>
      )}
      {actionError && <p role="alert" className="m-0 text-caption text-alert">{actionError}</p>}
    </AutoHeight>
  </Disclosure>;
}
