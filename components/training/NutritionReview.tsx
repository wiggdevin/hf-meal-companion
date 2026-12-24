"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import ProposalCard from "@/components/ProposalCard";
import Button from "@/components/ui/Button";
import CardFrame, { CardToneContext } from "@/components/ui/CardFrame";
import Chip from "@/components/ui/Chip";
import Disclosure from "@/components/ui/Disclosure";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import Tag, { type TagTone } from "@/components/ui/Tag";
import { AccountChanged, accountFetch, accountJson, isCurrent, type AccountHandle } from "@/lib/device/account";
import { loadStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { fetchTargetState } from "@/lib/targets/client";
import { settingsWithTargetRevision } from "@/lib/targets/revision";
import { nutritionReviewSchema, type Estimate, type NutritionReviewData } from "@/lib/training/nutrition-review";
import { useOnline } from "@/lib/use-online";
import { focusAfter } from "./place";
import { AccountGate, Aside, StatCell, StatusLine, useAbortSlot } from "./ui";

type Scenario = "current" | "partial" | "stale";
type Trouble = "offline" | "busy" | "failed";
type ReviewState = { state: "unread" | "reading" } | { state: "trouble"; trouble: Trouble }
  | { state: "ready"; data: NutritionReviewData };
const SCENARIOS: readonly [Scenario, string, string][] = [
  ["current", "Current", "Current TDEE estimate"], ["partial", "14d food gap", "14-day food gap"],
  ["stale", "28d stale", "28 days without logs"],
];
const TROUBLE: Record<Trouble, readonly ["attention" | "error", string, string]> = {
  offline: ["attention", "Nutrition review needs a connection",
    "Connect to read your current expenditure estimate and simulations. Nothing was changed."],
  busy: ["error", "Nutrition review is busy right now", "Wait a moment, then try again."],
  failed: ["error", "Couldn't read nutrition review", "No stale numbers are shown in its place. Try again in a moment."],
};
const STATUS: Record<Estimate["status"], readonly [string, TagTone, string]> = {
  estimating: ["Current estimate", "sage", "The estimate uses the food and weight history shown here."],
  held: ["Held", "yellow", "The estimate stays at its last value until there are enough recent logs."],
  burn_in: ["Learning", "neutral", "More days of food logs and weigh-ins will help refine the estimate."],
  blocked: ["Blocked", "red", "Estimates and proposals are paused for a safety or data check."],
};
const fmtKcal = (v: number) => Math.round(v).toLocaleString("en-US");
const sentence = (t: string) => (/[.!?]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);
/** On-demand nutrition review: target revision, current TDEE estimate, gap simulations, and pending proposal. */
export default function NutritionReview({ h, initiallyOpen = false }: { h: AccountHandle; initiallyOpen?: boolean }) {
  return <AccountGate h={h}><NutritionReviewPanel h={h} initiallyOpen={initiallyOpen} /></AccountGate>;
}
function NutritionReviewPanel({ h, initiallyOpen }: { h: AccountHandle; initiallyOpen: boolean }) {
  const online = useOnline();
  const [open, setOpen] = useState(initiallyOpen);
  const [review, setReview] = useState<ReviewState>({ state: "unread" });
  const [scenario, setScenario] = useState<Scenario>("current");
  const [said, setSaid] = useState("");
  const scenarioGroupId = useId();
  const slot = useAbortSlot(h);
  const place = useRef<HTMLDivElement>(null);
  const load = useCallback(async (doneNote = "") => {
    if (!slot.isMounted() || !isCurrent(h)) return;
    const req = slot.begin(); setReview({ state: "reading" }); setSaid("");
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (req.alive()) { req.done(); setReview({ state: "trouble", trouble: "offline" }); } return;
    }
    try {
      const res = await accountFetch(h, "/api/nutrition/review",
        { cache: "no-store", headers: { accept: "application/json" }, signal: req.signal });
      if (!req.alive()) return;
      if (!res.ok) { setReview({ state: "trouble", trouble: res.status === 429 ? "busy" : "failed" }); return; }
      const parsed = nutritionReviewSchema.safeParse(await accountJson<unknown>(h, res));
      if (!req.alive()) return;
      if (!parsed.success) { setReview({ state: "trouble", trouble: "failed" }); return; }
      setReview({ state: "ready", data: parsed.data }); setSaid(doneNote);
    } catch { if (req.alive()) setReview({ state: "trouble", trouble: "failed" }); }
    finally { req.done(); }
  }, [h, slot]);
  useEffect(() => {
    if (!initiallyOpen) return;
    let active = true; queueMicrotask(() => { if (active) void load(); }); return () => { active = false; };
  }, [initiallyOpen, load]);
  const toggle = (next: boolean) => {
    setOpen(next); setScenario("current");
    if (!next) { slot.cancel(); setReview({ state: "unread" }); setSaid(""); return; }
    void load();
  };
  // What was pressed goes while the review is read again: the keyboard waits on the review itself.
  const hold = () => { const at = document.activeElement; focusAfter(at && place.current?.contains(at) ? at : document.body, place.current); };
  const again = () => { place.current?.focus({ preventScroll: true }); void load(); };
  const onDecided = async () => {
    if (!slot.isMounted() || !isCurrent(h)) return;
    hold();
    setScenario("current"); const reread = load("Review refreshed.");
    try {
      const next = await fetchTargetState(fetch, h);
      if (isCurrent(h) && next.status === "ready" && next.target.revision) {
        const cur = loadStore();
        if (isCurrent(h)) {
          saveStore({ ...cur, settings: settingsWithTargetRevision(cur.settings, next.target.revision) });
          window.dispatchEvent(new Event(SYNCED_EVENT));
        }
      }
    } catch (e) { if (e instanceof AccountChanged || !isCurrent(h)) return; }
    await reread;
  };
  const data = review.state === "ready" ? review.data : null;
  const activeTitle = (SCENARIOS.find(([id]) => id === scenario) ?? SCENARIOS[0])[2];
  const activeEst = !data ? null : scenario === "current" ? data.current : scenario === "partial" ? data.partial : data.stale;
  const numCls = "m-0 numeral text-numeral-md text-charcoal";
  const tr = review.state === "trouble" ? TROUBLE[review.trouble] : null;
  return (
    <Disclosure title="Nutrition review" heading={2} open={open} onOpenChange={toggle}>
      <CardToneContext.Provider value={{ depth: 0, face: "raised" }}><div ref={place} tabIndex={-1} role="group" aria-label="Your review"
        className="flex flex-col gap-4 outline-none">
        <StatusLine text={said} />
        {review.state === "reading" && <p aria-live="polite" className="m-0 text-caption text-muted">Reading nutrition review…</p>}
        {tr && <Notice tone={tr[0]} title={tr[1]} action={{ label: "Try again", onClick: again }}>{tr[2]}</Notice>}
        {data && <>
          <div className="flex items-center justify-between gap-2">
            <Aside>{`As of ${data.date}`}</Aside><Button variant="ghost" size="sm" onClick={again}>Refresh</Button></div>
          {!data.target ? <Notice tone="neutral" title="No active target revision">
            Missing profile — training and rest day calorie targets are not set yet.</Notice>
            : <CardFrame as="section" size="sm" titleAs="h3" title="Active target" aside={<Tag tone="olive">{`Rev ${data.target.rev}`}</Tag>}>
              <dl className="m-0 grid grid-cols-2 gap-3">
                <StatCell label="Training days" value={<KcalText text={`${fmtKcal(data.target.training)} kcal`} />} valueClass={numCls} />
                <StatCell label="Rest days" value={<KcalText text={`${fmtKcal(data.target.rest)} kcal`} />} valueClass={numCls} /></dl>
              <p className="m-0 text-tiny text-muted">Only approving a proposal changes your targets here.</p>
            </CardFrame>}
          {!data.current ? <Notice tone="neutral" title="Missing profile — no TDEE estimate yet">
            Complete your profile to start an expenditure estimate.</Notice> : <>
            <div className="flex min-w-0 flex-col gap-1">
              <span id={scenarioGroupId} className="text-caption text-muted">Replay view</span>
              <div className="pill-in flex gap-1 p-1" role="group" aria-labelledby={scenarioGroupId}>
                {SCENARIOS.map(([id, label]) => <Chip key={id} selected={scenario === id}
                  onClick={() => setScenario(id)}>{label}</Chip>)}</div></div>
            {scenario !== "current" && <Notice tone="info" title="Read-only simulation">
              {`This view leaves out the last ${scenario === "partial" ? "14 days of food logs"
                : "28 days of food logs and weigh-ins"}. Your saved records stay unchanged.`}</Notice>}
            {!activeEst ? <Notice tone="neutral" title="Missing profile">No estimate is available for this replay view.</Notice>
              : <EstimateSection title={activeTitle} e={activeEst} simulation={scenario !== "current"} current={data.current} />}
            {scenario === "current" && data.current.qualifiedDays === 0 && data.current.weighInCount === 0 && (
              <Notice tone="neutral" title="No 28-day logs yet">
                Log meals and weigh-ins over the next few weeks to build a 28-day expenditure estimate.</Notice>)}
            {scenario === "current" && data.proposal?.status === "pending" && (
              <section aria-label="Pending target proposal" className="flex flex-col gap-2">
                <p className="m-0 text-caption font-medium text-charcoal">Pending target proposal</p>
                <ProposalCard proposal={data.proposal} offline={!online} onDecided={() => { void onDecided(); }} />
              </section>)}
            {scenario === "current" && !data.proposal && <Aside>No pending target proposal.</Aside>}
          </>}
        </>}
      </div></CardToneContext.Provider></Disclosure>);
}
function EstimateSection({ title, e, simulation, current }: { title: string; e: Estimate; simulation: boolean; current: Estimate }) {
  const [label, tone, summary] = STATUS[e.status];
  const quiet = e.status !== "estimating";
  const dataPct = Math.round(e.dataWeight * 100);
  const range = e.low !== null && e.high !== null && e.low > 0 && e.low < e.high
    ? `${fmtKcal(e.low)}–${fmtKcal(e.high)} kcal/day` : "—";
  const statCls = "m-0 text-caption font-medium text-charcoal tabular-nums";
  return (
    <CardFrame as="section" size="sm" titleAs="h3" title={title}
      aside={<Tag tone={tone}>{simulation && !quiet ? "Estimating" : label}</Tag>}>
      <div className="flex flex-col gap-1">
        <p className="m-0 flex flex-wrap items-baseline gap-x-2">{e.kcal !== null ? <>
          <span className={`numeral text-numeral-md ${quiet ? "text-graphite" : "text-charcoal"}`}>
            {quiet ? `${fmtKcal(e.kcal)} kcal` : <KcalText text={`${fmtKcal(e.kcal)} kcal`} />}</span>
          <span className="text-tiny text-muted">/ day</span>
        </> : <><span className="numeral text-numeral-md text-graphite">—</span>
          <span className="text-caption text-muted">No learned TDEE yet</span></>}</p>
        {range !== "—" && <p className="m-0 text-caption text-graphite">{`Estimated range ${range}`}</p>}</div>
      <p className="m-0 text-caption text-graphite">{summary}</p>
      {simulation && <p className="m-0 text-tiny text-muted">
        {`With all logs, ${current.kcal !== null ? `${fmtKcal(current.kcal)} kcal/day` : "no estimate yet"}.`}</p>}
      {!quiet && <p className="m-0 text-caption font-medium text-charcoal">
        {`${dataPct}% from logs · ${100 - dataPct}% from profile`}</p>}
      <div className="flex flex-col gap-1.5 border-t border-hairline pt-2">
        <p className="m-0 text-caption font-medium text-charcoal">Last 28 days</p>
        <dl className="m-0 grid grid-cols-3 gap-2">
          <StatCell label="Counted days" value={`${e.qualifiedDays} / 28`} valueClass={statCls} />
          <StatCell label="Weigh-ins" value={`${e.weighInCount} / 28`} valueClass={statCls} />
          <StatCell label="Missing intake" value={`${e.missingIntake} / 28`} valueClass={statCls} /></dl>
        <p className="m-0 text-tiny text-muted">Missing intake days are treated as unknown, never as 0 kcal.</p></div>
      {e.reason && <p className="m-0 border-t border-hairline pt-2 text-caption text-graphite">{sentence(e.reason)}</p>}</CardFrame>);
}
