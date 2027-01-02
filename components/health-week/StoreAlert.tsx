"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import Button from "@/components/ui/Button";
import { isAccountClosing, isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";
import { remindersRequest } from "@/lib/reminders/request";
import type { RemindersAnswer, ReminderSetStatus } from "@/lib/reminders/types";
import { getShoppingPeriod, listShoppingPeriods } from "@/lib/shopping-client";
import { currentShoppingPeriod } from "@/lib/shopping/current";
import { metresBetween } from "@/lib/shopping/distance";
import { STORE_NAME_MAX, type SavedStore } from "@/lib/shopping/saved-stores";
import { loadStores, onStoresChange } from "@/lib/shopping/stores-client";
import { shopRows, stillToBuy } from "@/lib/shopping/week/rows";

const RADIUS_M = 200;
const WAIT = "Waiting for your location…";
const ACTIVE = "Checking nearby stores while this page is open.";
const UNAVAILABLE = "Location is unavailable. Open Shop to check your list.";
const roundSpot = (value: number) => Math.round(value * 10_000) / 10_000;
const located = (s: SavedStore): s is SavedStore & { lat: number; lon: number } =>
  s.lat !== null && Math.abs(s.lat) <= 90 && s.lon !== null && Math.abs(s.lon) <= 180;

export type StoreArrival = {
  store: SavedStore;
  /** Unchecked items assigned to this store or without a store. */
  unchecked: number | null;
  /** Unchecked items across the whole active shopping list. */
  totalUnchecked?: number | null;
  supplements: readonly string[];
};
export type SaveStoreInput = { placeId: string; name: string; lat: number; lon: number };
export type StoreAlertProps = {
  account: AccountHandle;
  today: string;
  pendingSupplements?: readonly string[];
  inShop?: boolean;
  /** Currently chosen store for the active list, included in local proximity checks when located. */
  store?: SavedStore | null;
  /** Saved stores already loaded on this device, used as offline fallback for local checks. */
  stores?: readonly SavedStore[];
  /** Called on arrival so /shop can bring the actionable shopping list into view. */
  onArrive?: (arrival: StoreArrival) => void;
  /** Saves the current spot as a store only after explicit user input and consent. */
  onSaveStore?: (input: SaveStoreInput) => Promise<SavedStore>;
};

/** Read before GPS starts. A nearby fix never causes a request. */
async function remaining(account: AccountHandle, today: string) {
  const current = currentShoppingPeriod(await listShoppingPeriods(today, today, account), today);
  if (!current || !isCurrent(account) || isAccountClosing()) return null;
  const saved = await getShoppingPeriod(current.id, account);
  if (saved.readComplete === false || saved.period?.id !== current.id) return null;
  return shopRows(saved.period, saved.lines, saved.purchaseWindows ?? [], today).filter(stillToBuy).map((row) => row.storePlaceId);
}

function readCurrentSpot(): Promise<{ lat: number; lon: number } | "denied" | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation?.getCurrentPosition) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (!(coords.accuracy >= 0 && coords.accuracy <= RADIUS_M) || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) { resolve(null); return; }
        const lat = roundSpot(coords.latitude), lon = roundSpot(coords.longitude);
        resolve(Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null);
      },
      (err) => resolve(err.code === 1 ? "denied" : null),
      { enableHighAccuracy: false, maximumAge: 15_000, timeout: 15_000 },
    );
  });
}

type Alert = { status: string; near?: string };
/** Single visit, foreground only. Location fixes are never saved, reported or passed to a server without explicit consent. */
export default function StoreAlert({
  account, today, pendingSupplements = [], inShop = false, store = null, stores, onArrive, onSaveStore,
}: StoreAlertProps) {
  const [watching, setWatching] = useState(false);
  const [alert, setAlert] = useState<Alert | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [storeName, setStoreName] = useState("");
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const nameId = useId();
  const arriveRef = useRef(onArrive);
  const supplementsRef = useRef(pendingSupplements);
  const storeRef = useRef(store);
  const storesRef = useRef(stores);
  const hasSaveRef = useRef(Boolean(onSaveStore));
  const mounted = useRef(true);
  useEffect(() => {
    arriveRef.current = onArrive;
    supplementsRef.current = pendingSupplements;
    storeRef.current = store;
    storesRef.current = stores;
    hasSaveRef.current = Boolean(onSaveStore);
  });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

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
      const chosen = storeRef.current, cached = storesRef.current;
      const base = rows ?? (cached?.length || chosen ? [...(cached ?? [])] : null);
      if (!base) return stop({ status: "Couldn’t load saved stores. Check your connection and try again." });
      const merged = chosen && !base.some((r) => r.placeId === chosen.placeId) ? [chosen, ...base] : base;
      const places = merged.filter(located);
      if (!places.length) {
        const canSave = hasSaveRef.current;
        if (canSave) setSavingForm(true);
        return stop({
          status: canSave
            ? "Save a store with a location first, or save where you are now."
            : "Save a store with a location in Shop first.",
        });
      }
      watch = navigator.geolocation.watchPosition(({ coords }) => {
        if (!eligible()) return changed();
        if (!(coords.accuracy >= 0 && coords.accuracy <= RADIUS_M)) {
          setAlert({ status: "Waiting for a more accurate location…" });
          return;
        }
        const spot = { lat: coords.latitude, lon: coords.longitude };
        const [nearest] = places.map((candidate) => ({ store: candidate, m: metresBetween(spot, candidate) }))
          .sort((a, b) => a.m - b.m);
        if (nearest.m <= RADIUS_M) {
          const left = pending?.filter((id) => !id || id === nearest.store.placeId).length;
          const total = pending?.length;
          const status = left === undefined ? "Check what you still need before leaving."
            : total !== undefined && total !== left
              ? `At the start of this trip, your list had ${left} unchecked ${left === 1 ? "item" : "items"} here (${total} across your whole list).`
              : `At the start of this trip, your list had ${left} unchecked ${left === 1 ? "item" : "items"} here or without a store.`;
          stop({ near: nearest.store.name, status });
          arriveRef.current?.({
            store: nearest.store,
            unchecked: left ?? null,
            ...(total !== undefined ? { totalUnchecked: total } : {}),
            supplements: supplementsRef.current,
          });
        } else {
          setAlert({ status: ACTIVE });
        }
      }, () => stop({ status: UNAVAILABLE }), { maximumAge: 15_000, timeout: 60_000, enableHighAccuracy: false });
    };
    void start().catch(() => stop({ status: UNAVAILABLE }));
    return () => {
      stop(); gone(); storesChanged(); window.clearTimeout(cancel);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", changed);
    };
  }, [account, today, watching]);

  const closeSaveForm = () => {
    setSavingForm(false);
    setStoreName("");
    setConsent(false);
    setSaveError(null);
  };

  async function saveCurrentSpot() {
    const trimmed = storeName.trim();
    if (saving || !onSaveStore || !trimmed || !consent || !isCurrent(account) || isAccountClosing()) return;
    setSaving(true);
    setSaveError(null);
    try {
      const spot = await readCurrentSpot();
      if (!mounted.current || !isCurrent(account) || isAccountClosing()) return;
      if (spot === "denied") {
        setSaveError("Location permission was denied. Nothing was saved.");
        return;
      }
      if (!spot) {
        setSaveError(UNAVAILABLE);
        return;
      }
      const saved = await onSaveStore({ placeId: `local:${crypto.randomUUID()}`, name: trimmed, lat: spot.lat, lon: spot.lon });
      if (!mounted.current || !isCurrent(account)) return;
      closeSaveForm();
      setAlert({ status: `Saved ${saved.name}. Tap Use my location when you’re nearby.` });
    } catch (cause) {
      if (mounted.current && isCurrent(account)) {
        setSaveError(cause instanceof Error && cause.message ? cause.message : "Could not save this store. Try again.");
      }
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  return <div className="flex flex-col gap-2">
    <h3 className="m-0 text-body-md font-medium">Store reminder</h3>
    <p className="m-0 text-caption text-muted">
      {inShop
        ? `Check locally within ${RADIUS_M} m of a saved store while this page is open. Stops when you leave or after 30 minutes — no background tracking.`
        : `Show a reminder here within ${RADIUS_M} m of a saved store. This check stays on your device. It stops after 30 minutes or when you leave this page.`}
    </p>
    <div role="status" className="text-caption text-graphite">
      {alert?.near && <strong>Near {alert.near}. </strong>}{alert?.status}
      {alert?.near && pendingSupplements.length > 0 && <p className="mb-0 mt-2">
        Private pickup list · {pendingSupplements.join(", ")}. Check stock and labels in store.
      </p>}
      {alert && !watching && <div className="flex flex-wrap items-center gap-x-4">
        {!inShop && <Link className="tap inline-flex min-h-11 items-center underline" href="/shop">Shopping list</Link>}
        {(!inShop || pendingSupplements.length > 0) && (
          <Link className="tap inline-flex min-h-11 items-center underline" href="/routine#supplements">Review supplement list</Link>
        )}
        {inShop && (
          <Button size="sm" variant="ghost" onClick={() => setAlert(null)}>Clear</Button>
        )}
      </div>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button onClick={() => {
        if (!watching) setSavingForm(false);
        setAlert(watching ? null : { status: WAIT });
        setWatching(!watching);
      }}>
        {watching ? "Stop checking" : inShop ? "Use my location" : "Use location for this trip"}
      </Button>
      {onSaveStore && !watching && !savingForm && (
        <Button variant="tertiary" onClick={() => { setSaveError(null); setSavingForm(true); }}>
          Save current store
        </Button>
      )}
    </div>
    {onSaveStore && savingForm && (
      <form className="flex flex-col gap-2 rounded-2xl bg-fog p-3" onSubmit={(e) => { e.preventDefault(); void saveCurrentSpot(); }}>
        <label htmlFor={nameId} className="flex flex-col gap-1 text-caption text-charcoal">
          Store name
          <input
            id={nameId}
            type="text"
            className="well min-h-11 w-full px-3 text-body text-charcoal"
            placeholder="e.g., Trader Joe’s"
            maxLength={STORE_NAME_MAX}
            value={storeName}
            disabled={saving}
            onChange={(e) => { setStoreName(e.target.value); setSaveError(null); }}
          />
        </label>
        <label className="tap flex min-h-11 cursor-pointer items-center gap-2 text-caption text-graphite">
          <input
            type="checkbox"
            checked={consent}
            disabled={saving}
            onChange={(e) => { setConsent(e.target.checked); setSaveError(null); }}
          />
          Save this store name and my current location to my account for on-device reminders
        </label>
        {saveError && <p role="alert" className="m-0 text-caption text-alert">{saveError}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" status={saving ? "pending" : "idle"} disabled={saving || !storeName.trim() || !consent}>
            Save this store
          </Button>
          <Button variant="tertiary" disabled={saving} onClick={closeSaveForm}>Cancel</Button>
        </div>
      </form>
    )}
  </div>;
}

const PICKUP_TEXT = "Check your shopping list in Jados.";
/** Optional account reminder for a known trip, independent of GPS and with no product names. */
export function ScheduledPickup({ account, today, inline = false }: { account: AccountHandle; today: string; inline?: boolean }) {
  const [busy, setBusy] = useState(false), [message, say] = useState("");
  async function schedule(form: HTMLFormElement) {
    if (busy || !isCurrent(account) || isAccountClosing()) return;
    const data = new FormData(form);
    const date = String(data.get("date")), time = String(data.get("time"));
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    setBusy(true);
    try {
      const current = await remindersRequest<RemindersAnswer>(account, "");
      if (!isCurrent(account) || isAccountClosing()) return;
      if (!current.key) return say("This account can’t send phone reminders yet.");
      if (current.reminders.some((r) => r.nextAt && r.text === PICKUP_TEXT && r.zone === zone && r.date === date && r.time === time))
        return say("That shopping reminder is already scheduled.");
      const { status } = await remindersRequest<{ status: ReminderSetStatus }>(account, "", "POST", {
        id: crypto.randomUUID(), text: PICKUP_TEXT, date, time, days: null, zone,
      });
      if (isCurrent(account)) say(status === "set" ? `Scheduled for ${date} at ${time} (${zone}). Check that phone reminders are on.`
        : status === "past" ? "Choose a future date and time." : "Open Reminders to make room for another alert.");
    } catch {
      if (isCurrent(account)) say("Couldn’t confirm that alert. Check Reminders before trying again.");
    } finally { setBusy(false); }
  }
  const content = <>
    <p className="m-0 text-caption text-muted">Choose a time for one reminder without using location. Devices with reminders enabled can receive “{PICKUP_TEXT}” even after you close this page.</p>
    <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void schedule(e.currentTarget); }} onChange={() => say("")}>
      <fieldset disabled={busy} className="m-0 flex flex-col gap-2 border-0 p-0">
        <label className="flex flex-col gap-1 text-caption">Shopping date<input className="well min-h-11 w-full px-3 text-body" required name="date" type="date" min={today} defaultValue={today} /></label>
        <label className="flex flex-col gap-1 text-caption">Local time<input className="well min-h-11 w-full px-3 text-body" required name="time" type="time" /></label>
        <Button block type="submit" disabled={busy}>{busy ? "Scheduling…" : "Schedule once"}</Button>
      </fieldset>
      <p role="status" className="m-0 text-caption">{message}</p>
    </form>
    <Link className="tap inline-flex min-h-11 items-center text-caption underline" href="/settings/reminders">Enable phone reminders or manage alerts</Link>
  </>;
  if (inline) return <div className="flex flex-col gap-2">
    <h4 className="m-0 text-body font-medium text-charcoal">Schedule a shopping reminder</h4>
    {content}
  </div>;
  return <details>
    <summary className="min-h-11 py-3">Schedule a shopping reminder</summary>
    {content}
  </details>;
}
