"use client";

import { useEffect, useState } from "react";
import { assertCurrent, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { loadStore } from "@/lib/store";
import { loadConstraints } from "@/lib/constraints-client";
import { loadRuleReview } from "@/lib/rule-review-client";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import { initialStarterSelection, starterChoices, type Starter, type StarterMark } from "@/lib/foods/starter";
import { projectedConstraintProfile, type OnboardingState, type PreferenceFlag } from "@/lib/profile/onboarding-state";

const RULES_ERROR = "Couldn’t verify your food rules. Retry when you’re online.";
const REVIEW_ERROR = "Review your food rules in Foods › Avoids before choosing suggestions.";

async function fetchStarterData(h: AccountHandle, flags: readonly string[], pending: readonly string[]) {
  const [constraints, review, profiles] = await Promise.all([
    loadConstraints({ account: h }), loadRuleReview({ account: h }), fetchProfileInstances(h),
  ]);
  if (!constraints || !review || review.required) return { ok: false as const, error: review?.required ? REVIEW_ERROR : RULES_ERROR };
  assertCurrent(h);
  const profile = projectedConstraintProfile(flags as readonly PreferenceFlag[], constraints.profile, pending);
  return { ok: true as const, profile, instances: profiles.instances, choices: starterChoices(flags, profile, profiles.instances) };
}

/**
 * `preselectDefaults: false` leaves the v2 love round empty until the person taps or asks for picks.
 * `savedText` is the preferences text of an account that finished setup. When that account also has foods it eats it is
 * `settled`: only its own foods are ticked, plus foods named in text typed since. `changes` leaves its own foods out.
 */
export function useStarterStep(
  state: OnboardingState | null, enabled = true,
  options: { preselectDefaults?: boolean; pendingConditions?: readonly string[]; savedText?: string } = {},
) {
  const preselectDefaults = options.preselectDefaults ?? true; const savedText = options.savedText; const pendingKey = (options.pendingConditions ?? []).join("\u0001");
  const [choices, setChoices] = useState<Starter[] | null>(null); const [marks, setMarks] = useState<Record<string, StarterMark>>({});
  const [own, setOwn] = useState<Record<string, StarterMark>>({}); const [settled, setSettled] = useState(false);
  const [error, setError] = useState<string | null>(null); const [revision, setRevision] = useState(0);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const step = state?.step; const flags = state?.flags.join("|") ?? ""; const text = state?.prefsText ?? "";
  const makeKey = (userId: string, rev: number, pKey = pendingKey) => `${userId}\0${flags}\0${text}\0${pKey}\0${rev}`;

  useEffect(() => {
    if (!enabled || (step !== 4 && step !== 5)) return;
    let live = true; const h = currentAccountOrNull(); if (!h) return;
    const key = makeKey(h.userId, revision); if (loadedFor === key) return;
    const activeFlags = flags ? flags.split("|") : []; const pending = pendingKey ? pendingKey.split("\u0001") : [];
    void fetchStarterData(h, activeFlags, pending).then((res) => {
      if (!live) return;
      if (!res.ok) { setError(res.error); setChoices(null); return; }
      setLoadedFor(key); setChoices(res.choices); setError(null);
      const foods = Object.values(loadStore().foods);
      const selection = (said: string, defaults = false) => initialStarterSelection(
        activeFlags, res.profile, said, res.instances, foods, { preselectDefaults: defaults });
      const mine = selection(""); const hasOwn = savedText !== undefined && foods.some((f) => f.status === "eats");
      const before = hasOwn ? selection(savedText) : {};
      setOwn(mine); setSettled(hasOwn);
      setMarks(hasOwn ? Object.fromEntries(Object.entries(selection(text)).filter(([id, m]) => mine[id] === m || before[id] !== m))
        : selection(text, preselectDefaults));
    }).catch(() => { if (live) { setChoices(null); setError(RULES_ERROR); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, step, flags, text, pendingKey, revision, loadedFor, preselectDefaults, savedText]);

  const account = currentAccountOrNull();
  const current = enabled && account !== null && loadedFor === makeKey(account.userId, revision);

  async function reread(pendingOverride?: readonly string[]): Promise<Starter[] | null> {
    const h = currentAccountOrNull();
    if (!h) return null;
    let res: Awaited<ReturnType<typeof fetchStarterData>> | null;
    try { res = await fetchStarterData(h, flags ? flags.split("|") : [], pendingOverride ?? (pendingKey ? pendingKey.split("\u0001") : [])); }
    catch { res = null; }
    if (currentAccountOrNull()?.userId !== h.userId) return null;
    if (!res?.ok) { setError(RULES_ERROR); setChoices(null); return null; }
    const allowed = new Set(res.choices.map((i) => i.id));
    setChoices(res.choices); setError(null);
    setMarks((prev) => Object.fromEntries(Object.entries(prev).map(([id, m]) => [id, m === "eats" && !allowed.has(id) ? "neutral" : m])));
    setRevision((v) => v + 1); setLoadedFor(makeKey(h.userId, revision + 1, pendingOverride?.join("\u0001") ?? pendingKey));
    return res.choices;
  }

  return {
    choices: current ? choices : null, marks, error, settled,
    changes: Object.fromEntries(Object.entries(marks).filter(([id, m]) => m !== (own[id] ?? "neutral"))),
    retry: () => setRevision((v) => v + 1), reread,
    mark: (id: string, value: StarterMark) => setMarks((prev) => ({ ...prev, [id]: value })),
  };
}
