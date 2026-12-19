"use client";

import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

let reloadRequested = false;
let controllerReloaded = false;
let dismissedWorker: ServiceWorker | null = null;
const reloadPage = () => window.location.reload();
const settled = (worker: ServiceWorker) => worker.state === "activated" || worker.state === "redundant";

function reloadOnce(reload: () => void): void {
  if (!reloadRequested || controllerReloaded) return;
  controllerReloaded = true;
  reload();
}

export default function ServiceWorkerRegistrar({ reload = reloadPage }: { reload?: () => void } = {}) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const [requested, setRequested] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const container = navigator.serviceWorker;
    let live = true;
    let installing: ServiceWorker | null = null;
    let watched: ServiceWorker | null = null;

    const watch = (next: ServiceWorker | null) => {
      if (watched === next) return;
      watched?.removeEventListener("statechange", onWaitingState);
      watched = next;
      watched?.addEventListener("statechange", onWaitingState);
      if (live) setWaiting(next);
    };
    const onWaitingState = () => {
      if (!watched || !settled(watched)) return;
      if (watched.state === "activated") { watch(null); if (reloadRequested) reloadOnce(reload); return; }
      reloadRequested = false;
      if (live) setRequested(false);
      const next = registrationRef.current?.waiting ?? null;
      watch(container.controller && next && !settled(next) ? next : null);
    };
    const offer = () => {
      const candidate = registrationRef.current?.waiting ?? null;
      if (live && container.controller && candidate && !settled(candidate)) watch(candidate);
    };
    const onStateChange = () => { if (installing?.state === "installed") offer(); };
    const trackInstalling = () => {
      installing?.removeEventListener("statechange", onStateChange);
      installing = registrationRef.current?.installing ?? null;
      installing?.addEventListener("statechange", onStateChange);
      offer();
    };
    const onControllerChange = () => {
      if (reloadRequested) reloadOnce(reload);
      else if (watched && settled(watched)) watch(null);
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      registrationRef.current?.update().catch(() => {}).finally(() => { if (live) { trackInstalling(); offer(); } });
    };

    container.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisible);
    container.register("/sw.js").then((found) => {
      if (!live) return;
      registrationRef.current = found;
      found.addEventListener("updatefound", trackInstalling);
      trackInstalling(); offer();
    }).catch(() => {});

    return () => {
      live = false;
      container.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
      registrationRef.current?.removeEventListener("updatefound", trackInstalling);
      installing?.removeEventListener("statechange", onStateChange);
      watched?.removeEventListener("statechange", onWaitingState);
    };
  }, [reload]);

  function requestReload(offered: ServiceWorker): void {
    reloadRequested = true; setRequested(true);
    const target = offered.state === "redundant" ? (registrationRef.current?.waiting ?? null) : offered;
    if (!target || target.state === "activated") reloadOnce(reload);
    else target.postMessage({ type: "SKIP_WAITING" });
  }

  if (!waiting || waiting === dismissedWorker) return null;
  return (
    <div role="status" aria-live="polite" className="update-notice pill-in toast min-h-11 text-caption text-charcoal">
      <span className="min-w-0 flex-1">Update available</span>
      <button type="button" disabled={requested} className="tap update-notice-reload" onClick={() => requestReload(waiting)}>
        {requested ? "Reloading…" : "Reload"}
      </button>
      <button type="button" aria-label="Dismiss update notice" className="tap update-notice-dismiss"
        onClick={() => { dismissedWorker = waiting; setWaiting(null); }}>
        <X size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
