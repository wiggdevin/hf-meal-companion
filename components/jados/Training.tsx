"use client";

import { useState, useSyncExternalStore } from "react";
import { currentAccountOrNull, isAccountClosing, isCurrent } from "@/lib/device/account";
import { removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { shiftCalendarDay } from "@/lib/today/calendar";
import { todayIso } from "@/lib/settings/date";
import { parseProgramDoc, storedActiveProgram, subscribeActiveProgram, workoutOn } from "@/lib/training/active-program";
import { accountEpoch, parseSchedule, plannedOn, SCHEDULE_CHANGED, SCHEDULE_KEY, SCHEDULE_LAYOUTS, storedSchedule, subscribeSchedule,
  type Schedule, type ScheduleCount } from "@/lib/training/schedule";
import { Icon, Kit } from "./Kit";

export default function Training({ source }: { source?: string }) {
  const id = useSyncExternalStore(subscribeSchedule, accountEpoch, () => undefined);
  const raw = useSyncExternalStore(subscribeSchedule, storedSchedule, () => null);
  const saved = parseSchedule(raw);
  if (id === undefined) return null;
  return <Kit className="training-calendar"><details key={id}>
    <summary><Icon name="week" size={18} />{source ? "Plan a training week" : saved?.name || "Plan a training week"}
      <Icon name="down" size={15} /></summary>
    <Calendar raw={raw} saved={saved} source={source} />
  </details></Kit>;
}

function Calendar({ raw, saved, source }: { raw: string | null; saved: Schedule | null; source?: string }) {
  const [owner] = useState(currentAccountOrNull), [before, setBefore] = useState<{ original: string | null; written: string | null }>();
  const [count, setCount] = useState<ScheduleCount>(saved?.count ?? 3);
  const [name, setName] = useState(source?.slice(0, 60) || saved?.name || "Training");
  const [start, setStart] = useState(() => (source ? todayIso() : saved?.start ?? todayIso()));
  const [week, setWeek] = useState(0), [error, setError] = useState("");
  // Written elsewhere since, by a program added on this page: that is the week to show, and what "Replace schedule" starts from.
  const [shownRaw, setShownRaw] = useState(raw);
  if (raw !== shownRaw) {
    setShownRaw(raw);
    if (!source && saved && raw !== before?.written) { setStart(saved.start); setCount(saved.count); setName(saved.name); setWeek(0); }
  }
  const dates = Array.from({ length: 7 }, (_, i) => shiftCalendarDay(start, week * 7 + i));
  // A program writes its own week here, and trains on its own weekdays. The even spread is for a week planned by hand, or one being edited.
  const program = parseProgramDoc(useSyncExternalStore(subscribeActiveProgram, storedActiveProgram, () => null));
  const isProgram = (w: Schedule | null) => program !== null && w?.start === program.schedule.start && w.count === program.schedule.count
    && w.name === program.name.slice(0, 60);
  const ofProgram = isProgram(saved) && isProgram({ start, count, name });
  const asSaved = saved !== null && saved.start === start && saved.count === count;
  const trains = (date: string, i: number) => (ofProgram ? workoutOn(program, null, date) !== null : asSaved ? plannedOn(saved, date) !== null : SCHEDULE_LAYOUTS[count].includes(i));
  function commit(value: string | null, undo = false) {
    if (!owner || !isCurrent(owner) || isAccountClosing() || raw !== storedSchedule()) return;
    if (value === null) removeAccountItem(owner, SCHEDULE_KEY); else writeAccountItem(owner, SCHEDULE_KEY, value);
    if (storedSchedule() !== value) { setError("Could not save on this device."); return; }
    setBefore(undo ? undefined : { original: raw, written: value }); setError("");
    window.dispatchEvent(new Event(SCHEDULE_CHANGED));
    if (undo || value === null) {
      const r = parseSchedule(value);
      setStart(r?.start ?? todayIso()); setCount(r?.count ?? 3); setName(r?.name ?? "Training"); setWeek(0);
    }
  }
  // Another name on the same dates keeps the workouts that were moved. Other dates are another week.
  const encoded = JSON.stringify({ count, start, name: name.trim(), ...(asSaved && saved.moves ? { moves: saved.moves } : {}) });
  return <>
    <label>Plan name<input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></label>
    <label>Start date<input type="date" value={start}
      onChange={(e) => { if (/^\d{4}-\d\d-\d\d$/.test(e.target.value)) setStart(e.target.value); }} /></label>
    <div className="options" role="group" aria-label="Training days per week">{([2, 3, 4] as const).map((n) =>
      <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)}>{n} days</button>)}</div>
    <div className="row">
      <button type="button" aria-label="Previous training week" disabled={!week}
        onClick={() => setWeek(week - 1)}><Icon name="back" /></button>
      <b>Week {week + 1} of 4</b>
      <button type="button" aria-label="Next training week" disabled={week === 3}
        onClick={() => setWeek(week + 1)}><Icon name="next" /></button>
    </div>
    <div className="weekStrip">{dates.map((date, i) => <div key={date} className={trains(date, i) ? "lit" : ""}>
      <small>{new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "narrow" })}</small>{date.slice(8)}</div>)}</div>
    <p>Highlighted training dates repeat for four weeks. Saving here won’t log a workout or change your calorie targets.</p>
    {error && <p role="alert" aria-live="assertive">{error}</p>}
    {before && before.written === raw && (raw === null || encoded === raw)
      ? <div className="row"><b role="status" aria-live="polite">{raw ? "Saved in Train on this device" : "Schedule removed"}</b>
        <button type="button" onClick={() => commit(before.original, true)}>Undo</button></div>
      : <div className="row">{saved && <button type="button" onClick={() => commit(null)}>Clear</button>}
        <button type="button" className="mainAction" disabled={!name.trim()} onClick={() => commit(encoded)}>
          {saved ? "Replace schedule" : "Save schedule"}</button></div>}
  </>;
}
