"use client";
// Data hook for /body: TDEE-window daily health, nightly estimate, proposals, and body profile.
import { useCallback, useEffect, useRef, useState } from "react";
import { accountHandle, currentAccountOrNull } from "@/lib/device/account";
import { useBodyProfile, type BodyProfileRead } from "@/lib/body-profile-client";
import { chartDays, TDEE_WINDOW_DAYS } from "@/lib/body-window";
import { fetchExpenditure, fetchProposals, fetchTargets, type Fresh } from "@/lib/estimator-client";
import { fetchDaily } from "@/lib/health-client";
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
const windowRange = (now: Date = new Date()) => ({ from: isoDate(-(TDEE_WINDOW_DAYS - 1), now), to: isoDate(0, now) });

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

  const reload = useCallback(async () => {
    const read = ++dailyRead.current;
    const { from, to } = windowRange();
    const next = await fetchDaily(accountHandle(), from, to);
    if (read === dailyRead.current) setDaily(next);
  }, []);

  useEffect(() => {
    const h = currentAccountOrNull();
    if (!h) return;
    let [live, busy, again] = [true, false, false];
    const read = () => {
      if (busy) { again = true; return; }
      busy = true;
      const mine = ++dailyRead.current;
      const { from, to } = windowRange();
      void fetchDaily(h, from, to)
        .then((next) => { if (live && mine === dailyRead.current) setDaily(next); }, () => {})
        .finally(() => { busy = false; if (live && again) { again = false; read(); } });
    };
    read();
    window.addEventListener(SYNCED_EVENT, read);
    return () => { live = false; window.removeEventListener(SYNCED_EVENT, read); };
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

  return { daily, chart: chartDays(daily?.response?.days ?? []), estimate, estimateStatus, retryEstimate, pendingProposal, profile, reload, onProposalDecided };
}
