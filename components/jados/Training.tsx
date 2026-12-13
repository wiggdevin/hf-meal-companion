"use client";

import { useState, useSyncExternalStore } from "react";
import { currentAccountOrNull, isAccountClosing, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { todayIso } from "@/lib/settings/date";
import { Icon, Kit } from "./Kit";

const key = "training-schedule";
const changed = "jados:training";
const layouts = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 2, 4, 6] };
type Count = keyof typeof layouts;
type Schedule = { start: string; count: Count; name: string };
function read(raw: string | null): Schedule | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value.name !== "string" || value.name.length > 60 ||
      typeof value.start !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value.start)
      || shiftCalendarDay(value.start, 0) !== value.start || ![2, 3, 4].includes(value.count)) return null;
    return value;
  } catch { return null; }
}
function subscribe(refresh: () => void) {
  const ready = onAccountReady(refresh);
  const gone = onAccountGone(refresh);
  window.addEventListener(changed, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    ready(); gone();
    window.removeEventListener(changed, refresh);
    window.removeEventListener("storage", refresh);
  };
}
function epoch() { return isAccountClosing() ? undefined : currentAccountOrNull()?.epoch; }
function stored() {
  const owner = currentAccountOrNull();
  return owner && !isAccountClosing() ? readAccountItem(owner, key) : null;
}

/** A calendar inside the app only. They never log a session or change target revisions. */
export default function Training({ source }: { source?: string }) {
  const id = useSyncExternalStore(subscribe, epoch, () => undefined);
  const raw = useSyncExternalStore(subscribe, stored, () => null);
  const saved = read(raw);
  if (id === undefined) return null;
  return <Kit className="training-calendar">
    <details key={id}>
      <summary><Icon name="week" size={18} />{source ? "Plan a training week" : saved?.name || "Plan a training week"}<Icon name="down" size={15} /></summary>
      <Calendar raw={raw} saved={saved} source={source} />
    </details>
  </Kit>;
}

function Calendar({ raw, saved, source }: { raw: string | null; saved: Schedule | null; source?: string }) {
  const [owner] = useState(currentAccountOrNull);
  const [before, setBefore] = useState<{ original: string | null; written: string | null }>();
  const [count, setCount] = useState<Count>(saved?.count ?? 3);
  const [name, setName] = useState(source?.slice(0, 60) || saved?.name || "Training");
  const [start, setStart] = useState(() => source ? todayIso() : saved?.start ?? todayIso());
  const [week, setWeek] = useState(0);
  const [error, setError] = useState("");
  const dates = Array.from({ length: 7 }, (_, i) => shiftCalendarDay(start, week * 7 + i));
  function commit(value: string | null, undo = false) {
    if (!owner || !isCurrent(owner) || isAccountClosing() || raw !== stored()) return;
    if (value === null) removeAccountItem(owner, key);
    else writeAccountItem(owner, key, value);
    if (stored() !== value) { setError("Could not save on this device."); return; }
    setBefore(undo ? undefined : { original: raw, written: value });
    setError("");
    window.dispatchEvent(new Event(changed));
    if (undo || value === null) {
      const restored = read(value);
      setStart(restored?.start ?? todayIso()); setCount(restored?.count ?? 3);
      setName(restored?.name ?? "Training"); setWeek(0);
    }
  }
  return <>
    <label>Plan name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
    <label>Start date<input type="date" value={start} onChange={(e) => {
      if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) setStart(e.target.value);
    }} /></label>
    <div className="options">{([2, 3, 4] as const).map((n) => <button key={n} type="button"
      aria-pressed={count === n} onClick={() => setCount(n)}>{n} days</button>)}</div>
    <div className="row">
      <button type="button" aria-label="Previous training week" disabled={!week} onClick={() => setWeek(week - 1)}><Icon name="back" /></button>
      <b>Week {week + 1} of 4</b>
      <button type="button" aria-label="Next training week" disabled={week === 3} onClick={() => setWeek(week + 1)}><Icon name="next" /></button>
    </div>
    <div className="weekStrip">{dates.map((date, i) => <div key={date} className={layouts[count].includes(i) ? "lit" : ""}>
      <small>{new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "narrow" })}</small>{date.slice(8)}</div>)}</div>
    <p>Highlighted training dates repeat for four weeks. Saving here won’t log a workout or change your calorie targets.</p>
    {error && <p role="alert">{error}</p>}
    {before && before.written === raw && (raw === null || JSON.stringify({ count, start, name: name.trim() }) === raw) ? <div className="row"><b role="status">{raw ? "Saved in Train on this device" : "Schedule removed"}</b>
      <button type="button" onClick={() => commit(before.original, true)}>Undo</button></div>
      : <div className="row">{saved && <button type="button" onClick={() => commit(null)}>Clear</button>}
        <button type="button" className="mainAction" disabled={!name.trim()}
          onClick={() => commit(JSON.stringify({ count, start, name: name.trim() }))}>{saved ? "Replace schedule" : "Save schedule"}</button></div>}
  </>;
}
