"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { OUTBOX_QUEUED_EVENT } from "@/lib/sync/outbox";
import type { LoggedFood } from "@/lib/types";
import { isMergeHeld, MERGE_PENDING_EVENT } from "./actions";
import { readOpenDuplicateGroups, type OpenDuplicateGroup } from "./read";

const EVENTS = [SYNCED_EVENT, OUTBOX_QUEUED_EVENT, MERGE_PENDING_EVENT] as const;

export function useOpenDuplicateGroups(date: string, extras: readonly LoggedFood[]) {
  const [groups, setGroups] = useState<OpenDuplicateGroup[]>([]);
  const latest = useRef(extras);
  useEffect(() => { latest.current = extras; });
  const key = extras.map((e) => `${e.id}@${e.at}#${e.rev ?? ""}`).join("|");
  const generation = useRef(0);

  const read = useCallback(async () => {
    const mine = ++generation.current;
    const h = currentAccountOrNull();
    if (!h) { setGroups([]); return; }
    try {
      const next = await readOpenDuplicateGroups(h, date, latest.current);
      if (mine === generation.current && isCurrent(h)) {
        setGroups(next.filter((open) => !isMergeHeld(h, open.group.id)));
      }
    } catch {
      if (mine === generation.current && isCurrent(h)) setGroups([]);
    }
  }, [date]);

  useEffect(() => {
    let live = true;
    const run = () => { if (live) void read(); };
    run();
    for (const ev of EVENTS) globalThis.addEventListener?.(ev, run);
    const gone = onAccountGone(() => { if (live) setGroups([]); });
    const ready = onAccountReady(run);
    return () => {
      live = false;
      for (const ev of EVENTS) globalThis.removeEventListener?.(ev, run);
      gone();
      ready();
    };
  }, [read, key]);

  return { groups, reload: read } as const;
}
