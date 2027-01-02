"use client";
// Data hook for /body: Recovery and daily health, nightly estimate, proposals, and body profile.
import { useCallback, useEffect, useRef, useState } from "react";
import { accountHandle, currentAccountOrNull } from "@/lib/device/account";
import { useBodyProfile, type BodyProfileRead } from "@/lib/body-profile-client";
import { chartDays, TDEE_WINDOW_DAYS } from "@/lib/body-window";
import { fetchExpenditure, fetchProposals, fetchTargets, type Fresh } from "@/lib/estimator-client";
import { fetchDaily } from "@/lib/health-client";
import { BODY_CHANGED_EVENT } from "@/lib/health/body-changed";
import { withPhoneWeights } from "@/lib/health/daily";
import type { DailyHealthRow } from "@/lib/health/contract";
import type { ExpenditureResponse, ProposalSummary } from "@/lib/api-types";
import { loadStore, saveStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { settingsWithTargetRevision } from "@/lib/targets/revision";

export function isoDate(offsetDays: number, now: Date = new Date()): string {
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const windowRange = (now: Date = new Date()) => ({ from: isoDate(-Math.max(28, TDEE_WINDOW_DAYS - 1), now), to: isoDate(0, now) });

type DailyResult = Awaited<ReturnType<typeof fetchDaily>> | null;
export type EstimateStatus = "loading" | "ready" | "error";
export type BodyDashboardData = {
  daily: DailyResult; chart: DailyHealthRow[]; estimate: ExpenditureResponse | null; estimateStatus: EstimateStatus;
  retryEstimate: () => void; pendingProposal: Fresh<ProposalSummary[]> | null; profile: BodyProfileRead;
  reload: () => void; onProposalDecided: (decision: "approve" | "reject") => void;
};

/** `today` moves the window on: when it changes, the days are read again. */
export function useBodyDashboard(today?: string): BodyDashboardData {
  const [daily, setDaily] = useState<DailyResult>(null);
  const [estimate, setEstimate] = useState<ExpenditureResponse | null>(null);
  const [estimateStatus, setEstimateStatus] = useState<EstimateStatus>("loading");
  const [estimateRead, setEstimateRead] = useState(0);
  const [pendingProposal, setPendingProposal] = useState<Fresh<ProposalSummary[]> | null>(null);
  const profile = useBodyProfile();
  const dailyRead = useRef(0);
  const [phoneDays, setPhoneDays] = useState(() => loadStore().days);

  const reload = useCallback(async () => {
    const read = ++dailyRead.current;
    const { from, to } = windowRange();
    const next = await fetchDaily(accountHandle(), from, to, { body: true });
    if (read === dailyRead.current) setDaily(next);
  }, []);

  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    let [live, busy, again] = [true, false, false];
    const read = () => {
      setPhoneDays(loadStore().days); // Before the server answers, and without it.
      if (busy) { again = true; return; }
      busy = true;
      const mine = ++dailyRead.current;
      const { from, to } = windowRange();
      void fetchDaily(h, from, to, { body: true })
        .then((next) => { if (live && mine === dailyRead.current) setDaily(next); }, () => {})
        .finally(() => { busy = false; if (live && again) { again = false; read(); } });
    };
    read();
    const events = [SYNCED_EVENT, BODY_CHANGED_EVENT]; events.forEach((n) => window.addEventListener(n, read));
    return () => { live = false; events.forEach((n) => window.removeEventListener(n, read)); };
  }, [today]);

  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    let live = true;
    void fetchExpenditure(h).then((fresh) => {
      if (!live) return;
      setEstimate(fresh?.value ?? null);
      setEstimateStatus(fresh ? "ready" : "error");
    }, () => { if (live) setEstimateStatus("error"); });
    return () => { live = false; };
  }, [estimateRead]);

  const retryEstimate = useCallback(() => { setEstimateStatus("loading"); setEstimateRead((n) => n + 1); }, []);

  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    let live = true;
    void fetchProposals(h).then((next) => { if (live) setPendingProposal(next); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const onProposalDecided = useCallback(async (decision: "approve" | "reject") => {
    setPendingProposal(null);
    if (decision !== "approve") return;
    const targets = await fetchTargets();
    if (!targets?.revision) return;
    const current = loadStore();
    saveStore({ ...current, settings: settingsWithTargetRevision(current.settings, targets.revision) });
    window.dispatchEvent(new Event(SYNCED_EVENT));
  }, []);

  const chart = chartDays(withPhoneWeights(daily?.response?.days ?? [], phoneDays, today ?? isoDate(0)));
  return { daily, chart, estimate, estimateStatus, retryEstimate, pendingProposal, profile, reload, onProposalDecided };
}
