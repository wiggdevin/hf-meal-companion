"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { CaptureMethod } from "@/lib/capture/flags";
import { takeHeldLogIntent } from "@/lib/log/held-log-intent";
import { parseLogIntent, resolveLogIntent, withoutLogIntent, type LogIntent, type LogOpen } from "@/lib/log/log-intent";
import type { SlotId } from "@/lib/types";

export type LogRequest = { open: LogOpen; slot: SlotId | null; query?: string };

function takeAddressIntent(): LogIntent | null {
  const { pathname, search } = window.location;
  const intent = parseLogIntent(search, pathname);
  if (!intent) return null;
  const url = new URL(window.location.href), rest = withoutLogIntent(search, pathname);
  url.pathname = rest.pathname; url.search = rest.search;
  window.history.replaceState(window.history.state, "", url);
  return intent;
}

/** Handles `/log` deep links and post-onboarding held intents, clearing the URL latch on read. */
export function useLogIntent(ready: boolean, enabled: { methods: readonly CaptureMethod[]; scan: boolean },
  open: (request: LogRequest) => void): void {
  const pathname = usePathname(), search = useSearchParams()?.toString() ?? "";
  const latest = useRef({ enabled, open });
  useLayoutEffect(() => { latest.current = { enabled, open }; });
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const handle = () => {
      if (!alive) return;
      const fromAddress = takeAddressIntent(), held = takeHeldLogIntent();
      const intent = fromAddress ?? held;
      if (intent) latest.current.open({ open: resolveLogIntent(intent.mode, latest.current.enabled), slot: intent.slot,
        ...(intent.query ? { query: intent.query } : {}) });
    };
    handle();
    window.addEventListener("popstate", handle);
    return () => { alive = false; window.removeEventListener("popstate", handle); };
  }, [ready, pathname, search]);
}

export function LogIntentWatcher({ enabled, onOpen }: {
  enabled: { methods: readonly CaptureMethod[]; scan: boolean }; onOpen: (request: LogRequest) => void;
}): null {
  useLogIntent(true, enabled, onOpen);
  return null;
}
