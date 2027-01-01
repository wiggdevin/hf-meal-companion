"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import { isAccountClosing, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { getShoppingPeriod, listShoppingPeriods } from "@/lib/shopping-client";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { shopRows, stillToBuy } from "@/lib/shopping/week/rows";
import { metresBetween } from "@/lib/shopping/distance";
import { loadStores, onStoresChange } from "@/lib/shopping/stores-client";
import type { SavedStore } from "@/lib/shopping/saved-stores";

const RADIUS_M = 200;
const WAIT = "Waiting for your location…";
const ACTIVE = "Checking nearby stores while this page is open.";
const UNAVAILABLE = "Location is unavailable. Open Shop to check your list.";
const located = (s: SavedStore): s is SavedStore & { lat: number; lon: number } =>
  s.lat !== null && Math.abs(s.lat) <= 90 && s.lon !== null && Math.abs(s.lon) <= 180;

/** Read before GPS starts. A nearby fix never causes a request. */
async function remaining(account: AccountHandle, today: string) {
  const current = currentShoppingPeriod(await listShoppingPeriods(today, today, account), today);
  if (!current || !isCurrent(account) || isAccountClosing()) return null;
  const saved = await getShoppingPeriod(current.id, account);
  if (saved.readComplete === false || saved.period?.id !== current.id) return null;
  return shopRows(saved.period, saved.lines, saved.purchaseWindows ?? [], today).filter(stillToBuy).map((row) => row.storePlaceId);
}

type Alert = { status: string; near?: string };
/** Single visit, foreground only. Location fixes are never saved, reported or passed to a server. */
export default function StoreAlert({ account, today, pendingSupplements = [] }: {
  account: AccountHandle; today: string; pendingSupplements?: readonly string[];
}) {
  const [watching, setWatching] = useState(false);
  const [alert, setAlert] = useState<Alert | null>(null);

  useEffect(() => {
    if (!watching) return;
    let done = false, watch: number | undefined;
    const stop = (answer?: Alert) => {
      if (done) return;
      done = true;
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
      if (answer) { setWatching(false); setAlert(answer); }
    };
    const changed = () => stop({ status: "Store check stopped." });
    const hidden = () => { if (document.visibilityState !== "visible") changed(); };
    const gone = onAccountGone(changed), storesChanged = onStoresChange(changed);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", changed);
    const cancel = window.setTimeout(changed, 30 * 60_000);
    const eligible = () => !done && isCurrent(account) && !isAccountClosing() && document.visibilityState === "visible";
    const start = async () => {
      if (!navigator.geolocation) return stop({ status: UNAVAILABLE });
      const [rows, pending] = await Promise.all([loadStores(account), remaining(account, today).catch(() => null)]);
      if (!eligible()) return changed();
      if (!rows) return stop({ status: "Couldn’t load saved stores. Check your connection and try again." });
      const places = rows.filter(located);
      if (!places.length) return stop({ status: "Save a store with a location in Shop first." });
      watch = navigator.geolocation.watchPosition(({ coords }) => {
        if (!eligible()) return changed();
        if (!(coords.accuracy >= 0 && coords.accuracy <= RADIUS_M)) {
          setAlert({ status: "Waiting for a more accurate location…" });
          return;
        }
        const spot = { lat: coords.latitude, lon: coords.longitude };
        const [nearest] = places.map((store) => ({ store, m: metresBetween(spot, store) }))
          .sort((a, b) => a.m - b.m);
        if (nearest.m <= RADIUS_M) {
          const left = pending?.filter((id) => !id || id === nearest.store.placeId).length;
          const status = left === undefined ? "Check what you still need before leaving."
            : `At the start of this trip, your list had ${left} unchecked ${left === 1 ? "item" : "items"} here or without a store.`;
          stop({ near: nearest.store.name, status });
        }
        else setAlert({ status: ACTIVE });
      }, () => stop({ status: UNAVAILABLE }), { maximumAge: 15_000, timeout: 60_000, enableHighAccuracy: false });
    };
    void start().catch(() => stop({ status: UNAVAILABLE }));
    return () => {
      stop(); gone(); storesChanged(); window.clearTimeout(cancel);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", changed);
    };
  }, [account, today, watching]);

  return <div className="flex flex-col gap-2">
    <h3 className="m-0 text-body-md font-medium">Store reminder</h3>
    <p className="m-0 text-caption text-muted">Show a reminder here within {RADIUS_M} m of a saved store. This check stays on your device. It stops after 30 minutes or when you leave this page.</p>
    <div role="status" className="text-caption text-graphite">
      {alert?.near && <strong>Near {alert.near}. </strong>}{alert?.status}
      {alert?.near && pendingSupplements.length > 0 && <p className="mb-0 mt-2">
        Private pickup list · {pendingSupplements.join(", ")}. Check stock and labels in store.
      </p>}
      {alert && !watching && <div className="flex flex-wrap gap-x-4">
        <Link className="tap inline-flex min-h-11 items-center underline" href="/shop">Shopping list</Link>
        <Link className="tap inline-flex min-h-11 items-center underline" href="/routine#supplements">Review supplement list</Link>
      </div>}
    </div>
    <Button onClick={() => { setAlert(watching ? null : { status: WAIT }); setWatching(!watching); }}>
      {watching ? "Stop checking" : "Use location for this trip"}
    </Button>
  </div>;
}
