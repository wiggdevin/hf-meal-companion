"use client";

import { useId } from "react";
import { motion, useReducedMotionConfig } from "motion/react";
import Disclosure from "@/components/ui/Disclosure";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import { buttonClasses } from "@/components/ui/Button";
import { spring } from "@/lib/design/motion";
import type { ExpenditureResponse } from "@/lib/api-types";
import type { DailyHealthRow } from "@/lib/health/contract";
import type { ProfileState } from "@/lib/tdee";

export type TdeeLine = {
  key: "learned" | "profile" | "device"; label: string; value: string; detail: string; kcal: number | null;
  range?: string | null; dataWeight?: number | null; attention?: boolean; stale?: boolean; note?: string | null;
  action?: { label: string; href: string } | null; cycle?: string | null;
};
export type TdeeLinesInput = { estimate: ExpenditureResponse | null; profile: ProfileState; days: readonly DailyHealthRow[]; localDate?: string };
type Phase = NonNullable<ExpenditureResponse["phase"]>;

const DETAIL = "text-tiny font-normal text-muted";
const UPDATED = "Updated daily from your logged food and weigh-ins.";
const int = (v: number) => Math.round(v).toLocaleString("en-US");
const kcal = (v: number) => `${int(v)} kcal`;
const clause = (text: string | null | undefined) => (text ? text.charAt(0).toLowerCase() + text.slice(1) : "");
const sentence = (reason: string | null | undefined, fallback: string) => { const t = (reason ?? fallback).trim(); return /[.!?]$/.test(t) ? t : `${t}.`; };
const profileLine = (label: string, value: number): TdeeLine => ({ key: "profile", label, value: kcal(value), kcal: value, detail: "Your profile is the starting estimate." });

export function phaseOf(estimate: ExpenditureResponse): Phase | null {
  return estimate.phase === "starting" || estimate.phase === "provisional" || estimate.phase === "adaptive" ? estimate.phase : null;
}

export function fluidCycleLine(estimate: ExpenditureResponse): string | null {
  const days = estimate.fluidCycleDays;
  return typeof days === "number" && Number.isFinite(days) && days > 0
    ? `Your weight follows a ~${Math.round(days)}-day cycle; the estimate allows for it.` : null;
}

function rangeAround(e: ExpenditureResponse, center: number): string | null {
  const { tdeeLowKcal: low, tdeeHighKcal: high } = e;
  return typeof low === "number" && typeof high === "number" && Number.isFinite(low) && Number.isFinite(high)
    && low < high && center >= low && center <= high ? `${int(low)}–${int(high)}` : null;
}

function legacyLines(e: ExpenditureResponse): TdeeLine[] {
  const seed = e.profileTdeeKcal;
  if (e.status === "burn_in") {
    return typeof seed === "number" ? [{ ...profileLine("From your profile", seed), detail: `Your logs and weight will refine this in about ${e.learningDaysRemaining ?? 21} days.` }] : [];
  }
  const lines: TdeeLine[] = [];
  if (e.tdeeKcal !== null) {
    if (e.status === "held") lines.push({ key: "learned", label: "Last learned", value: kcal(e.tdeeKcal), kcal: e.tdeeKcal, detail: `Holding steady — ${sentence(e.reason, "not enough recent data")}` });
    else if (e.status === "blocked") lines.push({ key: "learned", label: "From logs + weight", value: kcal(e.tdeeKcal), kcal: e.tdeeKcal, detail: `Estimate updated. No target proposal: ${sentence(e.reason, "the proposed change was held")}` });
    else if (e.status === "estimating") {
      const extra = e.activityContext?.smoothing === "corroborated" ? " Your step trend agreed, so this update moved faster." : "";
      lines.push({ key: "learned", label: "From logs + weight", value: kcal(e.tdeeKcal), kcal: e.tdeeKcal, detail: `Updated today from your logged intake and weight trend.${extra}` });
    }
  }
  if (typeof seed === "number") lines.push(profileLine("Profile starting estimate", seed));
  return lines;
}

function phasedLines(e: ExpenditureResponse, phase: Phase): TdeeLine[] {
  const seed = e.profileTdeeKcal;
  if (phase === "starting" || e.tdeeKcal === null) {
    if (typeof seed !== "number") {
      return [{ key: "profile", label: "No estimate yet", value: "Not yet", kcal: null, range: null,
        detail: sentence(e.reason, "Finish your profile to start the estimate"), action: { label: "Set up your profile", href: "/settings" } }];
    }
    return [{ key: "profile", label: "From your profile", value: `about ${kcal(seed)}`, kcal: seed, range: rangeAround(e, seed),
      detail: sentence(e.reason, "Your profile is the starting estimate") }];
  }
  const w = typeof e.dataWeight === "number" && Number.isFinite(e.dataWeight) ? Math.min(1, Math.max(0, e.dataWeight)) : null;
  const base = { key: "learned" as const, value: `about ${kcal(e.tdeeKcal)}`, kcal: e.tdeeKcal, range: rangeAround(e, e.tdeeKcal), dataWeight: w };
  const label = w === null ? (phase === "adaptive" ? "Learned from your days" : "Your days and your profile") : w >= 1 ? "Learned from your days" : "Your days and your profile";
  const lead: TdeeLine = e.status === "held"
    ? { ...base, label: "Last estimate", dataWeight: null, stale: true, detail: sentence(e.reason, "Holding the last estimate") }
    : e.reviewFlag ? { ...base, label: "Needs a check", attention: true, dataWeight: null, range: null, detail: sentence(e.reason, "Check that every counted day is complete") }
      : e.status === "blocked" ? { ...base, label, detail: UPDATED, note: `No target suggestion: ${sentence(clause(e.reason) || null, "the proposed change was held")}` }
        : phase === "provisional" ? { ...base, label, detail: sentence(e.reason, "Learning from your logged food and weigh-ins") }
          : { ...base, label, detail: UPDATED, note: e.reason ? `No target suggestion yet: ${sentence(clause(e.reason), "")}` : null };
  const lines: TdeeLine[] = [{ ...lead, cycle: fluidCycleLine(e) }];
  if (typeof seed === "number") lines.push(profileLine("Starting estimate", seed));
  return lines;
}

export function tdeeLines(input: TdeeLinesInput): TdeeLine[] {
  const e = input.estimate;
  if (e === null) return [];
  const phase = phaseOf(e);
  const lines = phase ? phasedLines(e, phase) : legacyLines(e);
  const active = e.activityContext?.activeKcal7dAvg;
  if (active != null) lines.push({ key: "device", label: "Device active energy", value: `${int(active)} kcal/day estimate`, detail: "7-day device average · not added to your food target.", kcal: active });
  return lines;
}

export const firstTdeeLine = (lines: readonly TdeeLine[]) => lines.find((l) => l.key !== "device" && l.kcal !== null) ?? null;

function LearnedMeter({ weight }: { weight: number }) {
  const reduce = useReducedMotionConfig();
  const captionId = `${useId().replace(/:/g, "")}-meter`;
  const pct = Math.round(weight * 100);
  return <div className="mt-2 flex flex-col gap-1">
    <p id={captionId} className={`m-0 ${DETAIL}`}>Where this number comes from</p>
    <div role="meter" aria-labelledby={captionId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
      aria-valuetext={`${pct}% from your days, the rest from your profile`} className="flex h-2 w-full gap-0.5">
      <motion.span className="h-full rounded-full bg-primary" initial={false} animate={{ width: `${pct}%` }} transition={spring("smooth", reduce)} />
      <span className="h-full min-w-2 flex-1 rounded-full border border-muted" />
    </div>
    <div aria-hidden="true" className={`flex justify-between gap-3 ${DETAIL}`}><span>Your days</span><span>Your profile</span></div>
  </div>;
}

function LeadLine({ line }: { line: TdeeLine }) {
  const quiet = line.attention === true || line.stale === true;
  const value = line.value.charAt(0).toUpperCase() + line.value.slice(1);
  return <div className="flex flex-col gap-1" data-tdee-lead={line.key}>
    <p className={`m-0 ${DETAIL}`}>{line.label}</p>
    {line.attention && <Notice tone="attention" title={line.detail} className="my-1" />}
    {line.kcal !== null && <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-title tabular-nums">
      <span className={quiet ? "text-graphite" : "text-charcoal"}>{quiet ? value : <KcalText text={value} />}</span>
      {line.range && <span className="text-caption font-normal text-muted">range {line.range}</span>}
    </p>}
    {!line.attention && <p className="m-0 text-caption font-normal text-graphite">{line.detail}</p>}
    {line.note && <p className={`m-0 ${DETAIL}`}>{line.note}</p>}
    {line.cycle && <p className={`m-0 ${DETAIL}`}>{line.cycle}</p>}
    {line.action && <a href={line.action.href} className={buttonClasses({ className: "mt-2 self-start" })}>{line.action.label}</a>}
    {!line.attention && typeof line.dataWeight === "number" && line.dataWeight < 1 && <LearnedMeter weight={line.dataWeight} />}
  </div>;
}

export default function TdeeLines(input: TdeeLinesInput) {
  const lines = tdeeLines(input);
  const lead = lines.find((l) => l.key !== "device") ?? null;
  const rest = lines.filter((l) => l !== lead);
  const phased = input.estimate !== null && phaseOf(input.estimate) !== null && lead?.kcal != null;
  return (
    <div className="flex flex-col gap-2">
      {lead && <LeadLine line={lead} />}
      <div className={lead !== null && (rest.length > 0 || phased) ? "mt-2 flex flex-col" : "flex flex-col"}>
        {rest.map((line, i) => (
          <Disclosure key={line.key} variant="row" title={line.label} divider={lead !== null || i > 0}
            count={<span className="tabular-nums text-caption font-normal text-charcoal"><KcalText text={line.value} /></span>}>
            <p className={`m-0 ${DETAIL}`}>{line.detail}</p>
          </Disclosure>
        ))}
        {phased && <Disclosure variant="row" title="Which days count" divider={lead !== null || rest.length > 0}>
          <p className={`m-0 ${DETAIL}`}>A day counts when its calories are fully logged. From your first mark on Today, only days you mark as fully logged count.</p>
        </Disclosure>}
      </div>
    </div>
  );
}
