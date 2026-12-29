"use client";

import { useEffect, useState } from "react";
import { accountHandle, assertCurrent, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { loadStore, setFoodStatus } from "@/lib/store";
import { loadConstraints } from "@/lib/constraints-client";
import { loadRuleReview } from "@/lib/rule-review-client";
import { fetchProfileInstances } from "@/lib/profile/instances-client";
import { initialStarterSelection, starterChoices, starterForName, type Starter, type StarterMark } from "@/lib/foods/starter";
import { setFoodMembership } from "@/lib/foods/prefs-client";
import { starterRules } from "@/lib/profile/onboarding-client";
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

/** Takes these saved marks off, as "Remove" on Foods does. A mark that another device has changed since is left alone. */
async function clearSavedMarks(shown: Readonly<Record<string, StarterMark>>) {
  if (!Object.keys(shown).length) return;
  const h = accountHandle();
  for (const key of Object.keys(loadStore().foods)) {
    const food = loadStore().foods[key]; const mark = food && shown[starterForName(food.name)?.id ?? ""];
    if (!mark || food.status !== mark) continue;
    await setFoodMembership(food.name, null, { food: { ...food, status: "neutral" }, account: h, acknowledge: false, note: null });
    assertCurrent(h); setFoodStatus(key, "neutral");
  }
}

/**
 * `preselectDefaults: false` leaves the v2 love round empty until the person taps or asks for picks.
 * `savedText` is the preferences text of an account that finished setup. When that account also has foods it eats it is
 * `settled`: only its own foods are ticked, plus foods named in text typed since. `changes` leaves its own foods out.
 * `saveUnticked` clears own foods the person took the tick off; one that a changed rule took off keeps its mark.
 */
export function useStarterStep(
  state: OnboardingState | null, enabled = true,
  options: { preselectDefaults?: boolean; pendingConditions?: readonly string[]; savedText?: string } = {},
) {
  const preselectDefaults = options.preselectDefaults ?? true; const savedText = options.savedText; const pendingKey = (options.pendingConditions ?? []).join("\u0001");
  const [choices, setChoices] = useState<Starter[] | null>(null); const [marks, setMarks] = useState<Record<string, StarterMark>>({});
  const [own, setOwn] = useState<Record<string, StarterMark>>({}); const [settled, setSettled] = useState(false);
  const [tapped, setTapped] = useState<Record<string, StarterMark>>({}); const [tappedBy, setTappedBy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null); const [revision, setRevision] = useState(0);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const step = state?.step; const flags = state ? starterRules(state).join("|") : ""; const text = state?.prefsText ?? "";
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
      const next: Record<string, StarterMark> = hasOwn
        ? Object.fromEntries(Object.entries(selection(text)).filter(([id, m]) => mine[id] === m || before[id] !== m))
        : selection(text, preselectDefaults);
      // Taps outlast a reload. A kept Avoid always stands. A kept Eat or neutral is forgotten when the saved mark has
      // changed since the tap or the text now says Avoid, and a kept Eat also when a rule now takes the food out.
      // A forgotten neutral cannot make saveUnticked delete a newer mark.
      const allowed = new Set(res.choices.map((i) => i.id)); const kept = { ...(tappedBy === h.userId ? tapped : {}) };
      for (const [id, m] of Object.entries(kept)) {
        if (m === "avoid" || (mine[id] === own[id] && next[id] !== "avoid" && (m === "neutral" || allowed.has(id)))) next[id] = m;
        else delete kept[id];
      }
      setOwn(mine); setSettled(hasOwn); setTapped(kept); setTappedBy(h.userId); setMarks(next);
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
    try { res = await fetchStarterData(h, state ? starterRules(state) : [], pendingOverride ?? (pendingKey ? pendingKey.split("\u0001") : [])); }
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
    // Saved and tapped foods stay in the list without a mark, so no other row moves under the finger and the mark can come back.
    listed: [...Object.keys(own).filter((id) => own[id] !== "neutral"), ...Object.keys(tapped)],
    changes: Object.fromEntries(Object.entries(marks).filter(([id, m]) => m !== (own[id] ?? "neutral"))),
    retry: () => setRevision((v) => v + 1), reread,
    mark: (id: string, value: StarterMark) => {
      // Taking a new mark off brings the saved one back: a slip on Eat must not cost the person an Avoid.
      const slip = value === "neutral" && marks[id] !== "neutral" && marks[id] !== own[id];
      const next = slip ? own[id] ?? value : value;
      setMarks((prev) => ({ ...prev, [id]: next })); setTapped((prev) => ({ ...prev, [id]: next }));
    },
    saveUnticked: () => clearSavedMarks(Object.fromEntries(Object.entries(own).filter(([id, m]) => tapped[id] === "neutral" && m !== "neutral"))),
  };
}
