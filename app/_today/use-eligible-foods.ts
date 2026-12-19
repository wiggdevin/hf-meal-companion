"use client";

import { useEffect, useRef, useState } from "react";
import { currentAccountOrNull, isAccountClosing } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { latestWins } from "@/lib/today/latest-wins";
import { refreshStarterGate, type StarterGate } from "@/lib/foods/today-starter";
import {
  loadEligibleLocalFoodIds, needsConnection, recheckHeldOpenSet, StampedEligibleSet,
} from "@/lib/foods/eligible-client";

export function useEligibleFoods(viewedDate: string, nowMs: number, onRefresh: () => void) {
  const [starterGate, setStarterGate] = useState<StarterGate | null>(null);
  const [eligibleFoodIds, setEligibleFoodIds] = useState<Set<string> | null>(null);
  const [suggestionsOffline, setSuggestionsOffline] = useState(false);
  const [starterRefresh, setStarterRefresh] = useState(0);
  const [openVerdicts, setOpenVerdicts] = useState(0);
  const [debouncedDate, setDebouncedDate] = useState(viewedDate);
  const checkingRules = useRef(false);
  const readEligibleRef = useRef<() => Promise<void>>(async () => {});
  const prevDates = useRef({ viewed: viewedDate, debounced: "", freshness: viewedDate });
  const endedAskedAt = useRef<number | null>(null);
  useEffect(() => {
    const first = prevDates.current.viewed === ""; prevDates.current.viewed = viewedDate;
    const t = setTimeout(() => setDebouncedDate(viewedDate), first ? 0 : 300);
    return () => clearTimeout(t);
  }, [viewedDate]);

  useEffect(() => {
    const account = currentAccountOrNull();
    checkingRules.current = account !== null;
    if (!account) return;
    let live = true, ready = false, latestRead = 0;
    const active = () => live && !isAccountClosing() && currentAccountOrNull()?.epoch === account.epoch;
    const readOnce = latestWins<void>(async () => {
      if (!ready || !active()) return;
      const read = ++latestRead;
      checkingRules.current = true;
      try {
        const ids = await loadEligibleLocalFoodIds(account, loadStore().foods);
        if (!active() || read !== latestRead) return;
        setEligibleFoodIds(ids); setSuggestionsOffline(false); setStarterGate("ready"); onRefresh();
      } catch (error) {
        if (active() && read === latestRead) {
          setSuggestionsOffline(needsConnection(error)); setStarterGate("unavailable");
        }
      } finally { if (live) checkingRules.current = false; }
    });
    const readEligible = () => readOnce();
    readEligibleRef.current = readEligible;
    void (async () => {
      const status = await refreshStarterGate();
      if (!active()) return;
      checkingRules.current = false;
      if (status !== "ready") {
        setSuggestionsOffline(status === "unavailable" && typeof navigator !== "undefined" && !navigator.onLine);
        setStarterGate(status); return;
      }
      ready = true; await readEligible();
    })();
    window.addEventListener(SYNCED_EVENT, readEligible);
    return () => { live = false; window.removeEventListener(SYNCED_EVENT, readEligible); };
  }, [starterRefresh, onRefresh]);

  useEffect(() => {
    const prev = prevDates.current.debounced; prevDates.current.debounced = debouncedDate;
    if (prev && prev !== debouncedDate) void readEligibleRef.current();
  }, [debouncedDate]);
  useEffect(() => {
    if (!(eligibleFoodIds instanceof StampedEligibleSet) || !eligibleFoodIds.ended || endedAskedAt.current === nowMs) return;
    endedAskedAt.current = nowMs; void readEligibleRef.current();
  }, [nowMs, eligibleFoodIds]);
  // A20: mark held open sets provisional and recheck in an effect, never during render.
  useEffect(() => {
    if (prevDates.current.freshness === viewedDate) return;
    prevDates.current.freshness = viewedDate;
    if (!(eligibleFoodIds instanceof StampedEligibleSet) || !eligibleFoodIds.heldOpen || eligibleFoodIds.isWithdrawn) return;
    const account = currentAccountOrNull();
    if (!account) return;
    let live = true;
    void recheckHeldOpenSet(account, eligibleFoodIds).then((verdict) => {
      if (live && verdict !== "provisional") setOpenVerdicts((v) => v + 1);
    });
    return () => { live = false; };
  }, [viewedDate, eligibleFoodIds]);

  return {
    starterGate, eligibleFoodIds, suggestionsOffline, openVerdicts, checkingRules,
    retryStarter: () => setStarterRefresh((v) => v + 1),
  };
}
