"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import DayTypeToggle from "@/components/DayTypeToggle";
import { useToday } from "@/components/training/useToday";
import Button from "@/components/ui/Button";
import { applyDayType, undoDayType } from "@/lib/coach/apply-day-type";
import type { UndoToken } from "@/lib/coach/apply-shared";
import { assertCurrent, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { ROUTINE_CHANGED } from "@/lib/health-week/client";
import { useTrainingPause } from "@/lib/health-week/training-pause";
import type { DayTypeChoice } from "@/lib/plan-day";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { categoryFor, targetDayType } from "@/lib/targets";
import { targetRevisionOn } from "@/lib/targets/revision";
import { compareProfile } from "@/lib/today/food-day";
import { readFoodDay } from "@/lib/today/read-food-day";
import { PROGRAM_CHANGED } from "@/lib/training/active-program";
import { SCHEDULE_CHANGED } from "@/lib/training/schedule";

const Unavailable = () => <p role="status">Reconnect and reload to check meal swaps.</p>;
const QuickSwap = dynamic(() => import("./QuickSwap").catch(() => Unavailable),
  { ssr: false, loading: () => <p role="status">Opening meal options…</p> });
type Props = { date: string; onSaved?: () => void; onToggleMounted?: (date: string) => void };
type Check = Awaited<ReturnType<typeof readFoodDay>>;
type Change = Extract<UndoToken, { kind: "set_day_type" }>;
const events = ["focus", "jados:oura-synced", ROUTINE_CHANGED, PROGRAM_CHANGED, SCHEDULE_CHANGED];
const labels = { easy: "Easy session", short: "Short session", rest: "Rest selected" };

export default function QuickPlan({ date, onSaved, onToggleMounted }: Props) {
  const [owner, setOwner] = useState<AccountHandle | null>(null);
  const today = useToday();
  useEffect(() => {
    const ready = onAccountReady(setOwner), gone = onAccountGone(() => setOwner(null));
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!owner || date < today || !onToggleMounted) return;
    onToggleMounted(date);
    return () => onToggleMounted("");
  }, [owner, date, today, onToggleMounted]);
  return owner && date >= today ? <Plan key={owner.epoch + date} account={owner} date={date} today={today} onSaved={onSaved} /> : null;
}

function Plan({ account, date, today, onSaved }: Props & { account: AccountHandle; today: string }) {
  const [info, setInfo] = useState<Check | null>(null);
  const [kept, keep] = useState("");
  const [undo, setUndo] = useState<Change | null>(null);
  const [message, say] = useState(""), [busy, wait] = useState(false);
  const [open, show] = useState(false), [loaded, load] = useState(false), updating = useRef(false);
  const [, render] = useState(0);
  const paused = useTrainingPause(account, date);
  useEffect(() => {
    let run = 0;
    const refresh = () => {
      const id = ++run;
      if (document.visibilityState !== "visible") return;
      void readFoodDay(account, date, today).then(result => {
        if (run === id && isCurrent(account)) setInfo(result);
      }).catch(() => { if (run === id && isCurrent(account)) setInfo(null); });
    };
    const redraw = () => render(n => n + 1);
    window.addEventListener(SYNCED_EVENT, redraw);
    events.forEach(e => window.addEventListener(e, refresh));
    document.addEventListener("visibilitychange", refresh);
    refresh();
    return () => {
      run++;
      window.removeEventListener(SYNCED_EVENT, redraw);
      events.forEach(e => window.removeEventListener(e, refresh));
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [account, date, today]);

  const store = loadStore(), { settings } = store, saved = store.days[date];
  const target = targetRevisionOn(settings, date), override = saved?.dayTypeOverride;
  const day = targetDayType(date, override, settings), active = categoryFor(day);
  const check = compareProfile(settings, target, info?.trainingDays);
  const comparison = JSON.stringify([target?.revision, check.differences]);
  const needsReview = check.differences.length > 0 && kept !== comparison;
  const recommendation = paused || info?.ease ? "rest" : info?.expected;
  const change = recommendation && recommendation !== active ? recommendation : null;
  const reason = paused ? "Training paused" : info?.mode ? labels[info.mode] : info?.workout ?? (info?.expected === "rest" ? "Scheduled rest" : "");
  const advice = reason ? reason + (change ? ". Review this date’s meal plan." : "") : undefined;
  const refresh = () => {
    render(n => n + 1);
    if (onSaved) onSaved();
    else window.dispatchEvent(new Event(SYNCED_EVENT));
  };
  async function save(which: "training" | "rest" | "schedule" | "undo", inMenu = false) {
    if (updating.current) return;
    updating.current = true;
    wait(true);
    try {
      assertCurrent(account);
      const current = loadStore();
      if (override !== current.days[date]?.dayTypeOverride || targetRevisionOn(current.settings, date)?.revision !== target?.revision)
        throw new Error("Your plan changed. Check it again before saving.");
      if (which === "undo") {
        if (!undo) return;
        await undoDayType(undo, account);
        assertCurrent(account);
        setUndo(null); say("Previous meal plan restored.");
      } else {
        const action = await applyDayType({ kind: "set_day_type", dates: [date], dayAs: which, actionId: crypto.randomUUID(), flagged: [] }, account);
        assertCurrent(account);
        if (action.status === "failed") throw new Error(action.reason);
        if (action.token?.kind === "set_day_type") setUndo(action.token);
        say(which === "schedule" ? "Meals follow your schedule again." : "Using " + which + "-day meals for this date only.");
      }
      if (!inMenu) refresh();
    } catch (e) {
      if (isCurrent(account)) say(e instanceof Error ? e.message : "Couldn’t save the day. Try again.");
      if(inMenu)throw e;
    } finally {
      updating.current = false;
      if (isCurrent(account)) wait(false);
    }
  }
  const choose = (choice: DayTypeChoice) => save(choice.id === "clear" ? "schedule" : choice.id, true);
  return <section aria-label="Meal plan and recovery" className="surface flex min-w-0 flex-col gap-3 px-5 py-4 text-caption text-charcoal">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="m-0 text-title">Meal plan</h2>
      <DayTypeToggle date={date} dayType={day} override={override} quickMeals={saved?.floorDay ?? false}
        advice={advice} onDayChange={choose} onSaved={refresh} />
    </div>
    {info && <div className="flex flex-col gap-1 text-graphite">
      {reason && <strong>{reason}{info.mode && info.workout && !paused && info.mode !== "rest" ? " · " + info.workout : ""}</strong>}
      {info.recovery && !paused && <span>{info.recovery}</span>}
      {!info.reliable && <span>Couldn’t verify the full workout schedule. Check your routine.</span>}
      {target && <span>{Math.round(target[active].kcal)} kcal · {Math.round(target[active].protein)} g protein on your {active} plan</span>}
    </div>}
    {target && change && <div className="flex flex-col gap-2 rounded-2xl bg-fog p-3">
      <div>{info?.ease && !paused && info.mode !== "rest" ? "If you choose to rest, " : "For this date, "}
        you can switch to {Math.round(target[change].kcal)} kcal and {Math.round(target[change].protein)} g protein.
        Your workout and weekly targets stay the same.</div>
      <Button disabled={busy} onClick={() => void save(change)}>Use {change}-day meals</Button>
    </div>}
    {(message || undo) && <div className="flex flex-wrap items-center justify-between gap-2">
      <span role="status">{message}</span>
      {undo && <Button variant="quiet" size="sm" disabled={busy} onClick={() => void save("undo")}>Undo day change</Button>}
    </div>}
    <details className="border-t border-hairline">
      <summary className="tap cursor-pointer py-3 font-medium">{!target ? "Set up nutrition targets" : needsReview
        ? "Review differences in your nutrition targets" : "What sets these targets?"}</summary>
      {needsReview && <p>The plan uses different values for {check.differences.map(r => r.label.toLowerCase()).join(", ")}. Your saved targets still apply.</p>}
      {target?.inputs ? <>
        <p>{target.source === "manual" ? "Manual targets" : "Targets"} in effect from {target.effectiveFrom}. Formula · {target.inputs.formulaName}</p>
        <dl className="m-0 divide-y divide-hairline">
          {check.lines.map(row => <div className="py-2" key={row.label}>
            <dt className="font-medium">{row.label}</dt>
            <dd className="m-0 text-graphite">Used for targets · {row.used}
              {row.saved !== undefined && row.saved !== row.used && <strong className="block">Currently saved · {row.saved}</strong>}
            </dd>
          </div>)}
        </dl>
      </> : <p>Review your profile and current nutrition targets in Settings.</p>}
      {!!info?.records && <p>Imported findings are separate. Review any numbers in the original record before changing your profile.</p>}
      <div className="flex flex-wrap gap-x-4">
        {needsReview && <Button variant="quiet" onClick={() => keep(comparison)}>Keep my targets for this visit</Button>}
        <Link className="tap inline-flex min-h-11 items-center underline" href="/settings#goals">Review body &amp; targets</Link>
        <Link className="tap inline-flex min-h-11 items-center underline" href="/train">Workout schedule</Link>
        {!!info?.records && <Link className="tap inline-flex min-h-11 items-center underline" href="/routine#records">Imported records</Link>}
      </div>
      {kept === comparison && <p role="status">Targets kept. No settings changed.</p>}
    </details>
    {target && <Button block aria-expanded={open} onClick={() => { load(true); show(!open); }}>{open ? "Hide meal swaps" : "Quick meal & recipe swaps"}</Button>}
    {loaded && <div hidden={!open}><QuickSwap account={account} date={date} onSaved={refresh}
      version={JSON.stringify([target?.revision, day, saved?.floorDay, saved?.eaten, saved?.itemOverrides])} /></div>}
  </section>;
}
