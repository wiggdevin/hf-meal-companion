"use client";

import { useEffect, useState } from "react";
import type { Food } from "@/lib/foods";
import { loadEligibleLocalFoodIds, type StampedEligibleSet } from "@/lib/foods/eligible-client";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { currentEligibleView, foodRulesKey, UNJUDGED_DIET_FLAGS, type EligibleView } from "@/lib/foods/rule-marks";
import { foodRulesEpoch } from "@/lib/foods/rules-epoch";
import { currentAccountOrNull, isAccountClosing, onAccountGone } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import type { RuleMark, Settings } from "@/lib/types";

export const EATS_RULES_UNCHECKED = "Can't check your foods against your rules right now.";
export const EATS_RULES_CHECKING = "Checking your foods against your updated rules.";
export const EATS_RULES_FIRST_CHECK = "Checking your foods against your rules.";
export const EATS_RULES_STALE = "Can't check your foods against your rules right now. Marks may be out of date.";
export const ELIGIBLE_RETRY_MS = 30_000;
export const ELIGIBLE_REFRESH_MS = 120_000;
export const UNJUDGED_RETRY_MS = [30_000, 120_000] as const;
export const EATS_NOT_CHECKED = "Not checked against your food rules yet.";

type ReadState = { set: StampedEligibleSet | null; failed: boolean; pending: boolean };
type EatsRuleMarks = { markFor: (food: Food) => RuleMark | null; notice: { tone: "neutral" | "attention"; title: string } | null };

export function eatsRuleMark(
  food: Food, view: (Pick<EligibleView, "marks"> & Partial<Pick<EligibleView, "ids">>) | undefined,
  sentences?: ReadonlyMap<string, RuleMark>,
): RuleMark | null {
  if (food.status !== "eats") return null;
  const mark = view?.marks.get(food.id);
  const sentence = sentences?.get(food.id);
  if (mark && sentence?.verdict === mark.verdict) return sentence;
  if (mark) return { verdict: mark.verdict, reason: `${food.name.trim() || "This food"} ${mark.reason}` };
  if (view?.ids && !view.ids.has(food.id)) return { verdict: "unknown", reason: EATS_NOT_CHECKED };
  return null;
}

function eligibleInputsKey(
  foods: Record<string, Food>, refs: ReturnType<typeof readPrefRefCache>,
  settings: Pick<Settings, "dietPrefs">, epoch: number,
): string {
  const eats = Object.values(foods).filter((f) => f.status === "eats")
    .map((f) => [f.id, f.name, refs[f.id]?.userRefId ?? "", refs[f.id]?.catalogRefId ?? ""].join("\u0001")).sort();
  return JSON.stringify([epoch, foodRulesKey(settings), eats]);
}

export function useEatsRuleMarks(
  foods: Record<string, Food> | null, settings: () => Pick<Settings, "dietPrefs"> = () => loadStore().settings,
): EatsRuleMarks {
  const [read, setRead] = useState<ReadState>({ set: null, failed: false, pending: false });
  useEffect(() => {
    const account = currentAccountOrNull();
    if (!account) return;
    let live = true, inFlight = false, again = false, lastOk = false, lastAttempt = 0, unjudged = 0;
    let lastKey: string | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let refresh: ReturnType<typeof setInterval> | null = null;
    const wait = () => (!lastOk ? ELIGIBLE_RETRY_MS : unjudged > 0 ? UNJUDGED_RETRY_MS[Math.min(unjudged, UNJUDGED_RETRY_MS.length) - 1] : ELIGIBLE_REFRESH_MS);
    const active = () => live && !isAccountClosing() && currentAccountOrNull()?.epoch === account.epoch;
    const run = async (force = false) => {
      if (!active()) return;
      if (inFlight) { again = true; return; }
      const store = loadStore();
      const key = eligibleInputsKey(store.foods, readPrefRefCache(account.userId), store.settings, foodRulesEpoch());
      if (!force && key === lastKey && Date.now() - lastAttempt < wait()) return;
      if (retry) { clearTimeout(retry); retry = null; }
      inFlight = true; lastKey = key; lastAttempt = Date.now();
      setRead((cur) => ({ ...cur, pending: true }));
      try {
        const next = await loadEligibleLocalFoodIds(account, store.foods);
        lastOk = true;
        unjudged = next.rulesKey === foodRulesKey(store.settings) ? 0 : unjudged + 1;
        if (active()) setRead({ set: next, failed: false, pending: false });
        if (unjudged > 0 && active()) retry = setTimeout(() => { retry = null; void run(); }, wait());
      } catch {
        lastOk = false;
        if (active()) setRead((cur) => ({ ...cur, failed: true, pending: false }));
      } finally {
        inFlight = false;
        if (again && active()) { again = false; void run(); }
      }
    };
    const onSynced = () => { void run(); };
    const stopRefresh = () => { if (refresh) clearInterval(refresh); refresh = null; };
    const startRefresh = () => { stopRefresh(); if (document.visibilityState !== "hidden") refresh = setInterval(() => { void run(true); }, ELIGIBLE_REFRESH_MS); };
    const onVisibility = () => { startRefresh(); if (document.visibilityState !== "hidden") void run(); };
    void run();
    startRefresh();
    window.addEventListener(SYNCED_EVENT, onSynced);
    document.addEventListener("visibilitychange", onVisibility);
    const offGone = onAccountGone(() => { live = false; stopRefresh(); setRead({ set: null, failed: false, pending: false }); });
    return () => {
      live = false; if (retry) clearTimeout(retry); stopRefresh();
      window.removeEventListener(SYNCED_EVENT, onSynced); document.removeEventListener("visibilitychange", onVisibility); offGone();
    };
  }, []);
  return eatsMarksFrom(foods, read, settings);
}

function eatsMarksFrom(foods: Record<string, Food> | null, { set, failed, pending }: ReadState, settings: () => Pick<Settings, "dietPrefs">): EatsRuleMarks {
  if (!foods || !Object.values(foods).some((f) => f.status === "eats")) return { markFor: () => null, notice: null };
  const current = set && !set.revoked ? set : null;
  const view = current ? currentEligibleView(foods, settings(), current) : undefined;
  if (view) return { markFor: (food) => eatsRuleMark(food, view, current?.sentences), notice: failed ? { tone: "attention", title: EATS_RULES_STALE } : null };
  const unchecked = { tone: "attention" as const, title: EATS_RULES_UNCHECKED };
  const checking = { tone: "neutral" as const, title: EATS_RULES_CHECKING };
  if (current) {
    // Judged without the diet choices: its blocks still stand, and everything else reads as not checked.
    const unjudged = current.rulesKey === UNJUDGED_DIET_FLAGS;
    const kept = { marks: new Map([...current.marks].filter(([, m]) => unjudged || m.verdict === "unknown")), ids: new Set<string>() };
    return { markFor: (food) => eatsRuleMark(food, kept, current.sentences), notice: pending ? checking : unchecked };
  }
  if (set) return { markFor: () => null, notice: failed && !pending ? unchecked : checking };
  return { markFor: () => null, notice: failed ? unchecked : { tone: "neutral", title: EATS_RULES_FIRST_CHECK } };
}
