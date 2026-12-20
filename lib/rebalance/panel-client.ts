"use client";
// Read-only client hook for the Rebalance panel; access gate fails closed in all environments.
import { useEffect, useState } from "react";
import { accountFetch, accountJson, currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { projectPanelSlots } from "@/lib/plan/panel-slots";
import { resolveDay } from "@/lib/resolve";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { targetDayFor } from "@/lib/targets/revision";
import { todayResolveInputs, type TodayLive } from "@/lib/today/resolve-inputs";
import { dayBalance, panelNow } from "./balance";
import { classifyDay } from "./classify";
import { buildRebalancePanel, type RebalancePanel } from "./panel";

const [HIDDEN, MINUTE_MS]: [RebalancePanel, number] = [{ show: false }, 60_000];

async function readRebalanceAccess(account: AccountHandle): Promise<boolean> {
  try {
    const res = await accountFetch(account, "/api/rebalance/access", { cache: "no-store" }, { budget: "prefs" });
    return res.ok && (await accountJson<{ enabled?: unknown }>(account, res))?.enabled === true;
  } catch { return false; }
}

export function useRebalancePanel(date: string, live?: TodayLive): RebalancePanel {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [enabled, setEnabled] = useState(false);
  const [, bump] = useState(0);

  useEffect(() => {
    const ready = onAccountReady((next) => setAccount((prev) => (prev?.epoch === next.epoch ? prev : next)));
    const gone = onAccountGone(() => { setAccount(null); setEnabled(false); });
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!account) return;
    let active = true;
    void readRebalanceAccess(account).then((ok) => { if (active) setEnabled(ok); });
    return () => { active = false; };
  }, [account]);
  useEffect(() => {
    const tick = () => bump((v) => v + 1);
    window.addEventListener(SYNCED_EVENT, tick);
    const timer = window.setInterval(tick, MINUTE_MS);
    return () => { window.removeEventListener(SYNCED_EVENT, tick); window.clearInterval(timer); };
  }, []);

  if (!account || !enabled) return HIDDEN;
  const stored = loadStore();
  const { store, args } = todayResolveInputs(stored, date, live ?? { accepted: null, recipeAccessEnabled: false, ruleReviewReady: stored.settings.ruleReviewReady === true });
  const now = new Date();
  const day = resolveDay(...args);
  const balance = dayBalance(day, projectPanelSlots(day, store.days[date]), panelNow(now));
  return buildRebalancePanel(classifyDay(date, targetDayFor(now), balance), balance, day);
}
