"use client";
import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { foodRulesEpoch, RECIPE_SELECTIONS_EVENT, recipeVerdictEpoch, SYNCED_EVENT } from "@/lib/foods/rules-epoch";
import { avoidMark, foodRulesKey, RECIPE_RECHECK } from "@/lib/foods/rule-marks";
import { normalizePreferenceFlags } from "@/lib/profile/onboarding-state";
import { avoidedLine, localAvoids, type AvoidLine, type LocalAvoids } from "@/lib/recipes/local-avoid";
import { loadStore } from "@/lib/store";
import { equalJitter, type RandomSource } from "@/lib/jitter";
import type { RuleMark, Settings } from "@/lib/types";

export const RECIPE_AVOID_CHANGED = "recipe-avoid-changed";
export const RULE_SIGNAL_DEBOUNCE_MS = 600;
export const RECIPE_RETRY_MS = [30_000, 120_000] as const;
export const MAX_RECIPE_RETRIES = 6;
export const UNJUDGED_RECIPE_RULES = "unjudged-recipe-rules";
export const RECIPE_RECHECK_MARK: RuleMark = { verdict: "unknown", reason: RECIPE_RECHECK };
const RULE_EVENTS = [SYNCED_EVENT, RECIPE_SELECTIONS_EVENT, RECIPE_AVOID_CHANGED] as const;

export const recipeRetryDelay = (step: number, random?: RandomSource): number | null =>
  step < MAX_RECIPE_RETRIES ? equalJitter(RECIPE_RETRY_MS[Math.min(step, RECIPE_RETRY_MS.length - 1)], random) : null;
type Store = Partial<ReturnType<typeof loadStore>> | undefined;
const knownFlag = (f: unknown): f is string => typeof f === "string" && normalizePreferenceFlags([f]).length === 1;
export function judgedRulesKey(body: unknown): string {
  if (!body || typeof body !== "object") return UNJUDGED_RECIPE_RULES;
  const { ruleFlags, rulesFingerprint } = body as { ruleFlags?: unknown; rulesFingerprint?: unknown };
  return rulesFingerprint === null || !Array.isArray(ruleFlags) || !ruleFlags.every(knownFlag)
    ? UNJUDGED_RECIPE_RULES : foodRulesKey({ dietPrefs: { flags: ruleFlags } });
}
export const phoneRulesKey = () => foodRulesKey(((loadStore() as Store)?.settings ?? {}) as Pick<Settings, "dietPrefs">);
export const phoneAvoids = (): LocalAvoids => localAvoids((loadStore() as Store)?.foods);
export const localAvoidMark = (lines: readonly AvoidLine[] | undefined): RuleMark | null => {
  const name = avoidedLine(lines, phoneAvoids());
  return name === undefined ? null : avoidMark(name);
};

let avoidEdits = 0;
if (typeof window !== "undefined") window.addEventListener(RECIPE_AVOID_CHANGED, () => { avoidEdits += 1; });
const phoneRuleInputs = () => JSON.stringify([foodRulesEpoch(), phoneRulesKey(), phoneAvoids().key, avoidEdits]);
export const recipeRuleInputs = () => `${recipeVerdictEpoch()}|${phoneRuleInputs()}`;
const subscribe = (onChange: () => void) => {
  for (const ev of RULE_EVENTS) window.addEventListener(ev, onChange);
  return () => { for (const ev of RULE_EVENTS) window.removeEventListener(ev, onChange); };
};
export const useRecipeRuleInputs = () => useSyncExternalStore(subscribe, recipeRuleInputs, () => "");
export const usePhoneRuleInputs = () => useSyncExternalStore(subscribe, phoneRuleInputs, () => "");
export const verdictNow = (mark: RuleMark | null | undefined, inputs: string | undefined, current: string) =>
  inputs !== undefined && current !== "" && inputs !== current ? RECIPE_RECHECK_MARK : mark;

type Judged = { ruleMark?: RuleMark | null; ruleMarkRulesKey?: string; ingredients?: readonly AvoidLine[] };
export function shownRecipeRuleMark(recipe: Judged, stale: boolean, phoneKey: string): RuleMark | null | undefined {
  const held = localAvoidMark(recipe.ingredients);
  if (held) return held;
  // A block stands although the diet choices could not be judged. A later rules change still re-checks it.
  if (!stale && recipe.ruleMarkRulesKey === UNJUDGED_RECIPE_RULES && recipe.ruleMark?.verdict === "blocked") return recipe.ruleMark;
  return recipe.ruleMarkRulesKey === undefined ? recipe.ruleMark : stale || recipe.ruleMarkRulesKey !== phoneKey ? RECIPE_RECHECK_MARK : recipe.ruleMark;
}
export const recipesJudgedNow = (recipes: readonly Judged[]) => {
  const key = phoneRulesKey();
  return recipes.every((r) => r.ruleMarkRulesKey === undefined || r.ruleMarkRulesKey === key);
};
export const RecipeFreshness = createContext<{ stale: boolean }>({ stale: false });
export const useShownRecipeRuleMark = (recipe: Judged) => shownRecipeRuleMark(recipe, useContext(RecipeFreshness).stale, phoneRulesKey());

export type ReadOutcome<T> = { status: "applied"; value: T } | { status: "failed"; error: unknown } | { status: "superseded" };
type Load<T> = (signal: AbortSignal) => Promise<T>;
type Apply<T> = (value: T, inputs: string) => void;
export type RecipeReaderControls<T> = { read: (load: Load<T>) => Promise<ReadOutcome<T>>; clear: () => void };

export class RecipeReader<T> {
  private gen = 0; private controller: AbortController | null = null;
  private inFlight = false; private pending = false; private load: Load<T> | null = null;
  private step = 0; private unanswered = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inputs = recipeRuleInputs(); private stale = false;
  constructor(private hooks: { apply: Apply<T>; judged: (v: T) => boolean; setStale: (s: boolean) => void; retryAsks?: boolean; random?: RandomSource }) {}
  setCallbacks(apply: Apply<T>, judged: (v: T) => boolean) { this.hooks = { ...this.hooks, apply, judged }; }
  syncPass() { const inputs = recipeRuleInputs(); if (inputs !== this.inputs) { this.inputs = inputs; this.signal(); } }
  read(load: Load<T>): Promise<ReadOutcome<T>> { this.stopTimers(); this.step = 0; this.pending = false; this.unanswered = false; return this.start(load, "ask"); }
  signal() {
    if (!this.load) return;
    this.inputs = recipeRuleInputs(); this.markStale(true);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => { this.debounceTimer = null; this.step = 0; this.reread(); }, RULE_SIGNAL_DEBOUNCE_MS);
  }
  online() { if (this.unanswered && !this.debounceTimer) { this.stopTimers(); this.step = 0; this.reread(); } }
  clear() {
    this.stopTimers(); this.controller?.abort(); this.gen += 1;
    this.controller = null; this.inFlight = false; this.pending = false; this.load = null;
    this.step = 0; this.unanswered = false; this.markStale(false);
  }
  private markStale(stale: boolean) { if (this.stale !== stale) { this.stale = stale; this.hooks.setStale(stale); } }
  private stopTimers() {
    for (const t of [this.retryTimer, this.debounceTimer]) if (t) clearTimeout(t);
    this.retryTimer = null; this.debounceTimer = null;
  }
  private reread() { if (this.load) { if (this.inFlight) this.pending = true; else void this.start(this.load, "reread"); } }
  private retry() {
    this.unanswered = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    const delay = recipeRetryDelay(this.step, this.hooks.random);
    if (delay === null) { this.retryTimer = null; return; }
    this.step += 1;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.reread(); }, delay);
  }
  private start(load: Load<T>, kind: "ask" | "reread"): Promise<ReadOutcome<T>> {
    this.controller?.abort();
    const gen = ++this.gen; const controller = new AbortController();
    this.controller = controller; this.inFlight = true; this.load = load;
    const snapshot = (this.inputs = recipeRuleInputs());
    const latest = () => gen === this.gen && !controller.signal.aborted;
    return load(controller.signal).then((value): ReadOutcome<T> => {
      if (!latest()) return { status: "superseded" };
      this.hooks.apply(value, snapshot);
      if (recipeRuleInputs() !== snapshot) { this.markStale(true); if (!this.pending && !this.debounceTimer) this.signal(); }
      else if (this.hooks.judged(value)) {
        this.step = 0; this.unanswered = false;
        if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
        this.markStale(false);
      } else this.retry();
      return { status: "applied", value };
    }, (error: unknown): ReadOutcome<T> => {
      if (!latest()) return { status: "superseded" };
      if (kind === "ask" && !this.hooks.retryAsks) this.load = null; else this.retry();
      return { status: "failed", error };
    }).finally(() => {
      if (gen !== this.gen) return;
      this.inFlight = false; this.controller = null;
      if (this.pending) { this.pending = false; this.reread(); }
    });
  }
}

export function useRecipeReader<T>({ apply, judged, retryAsks = false }: { apply: Apply<T>; judged: (v: T) => boolean; retryAsks?: boolean }) {
  const [stale, setStale] = useState(false);
  const [instance] = useState(() => new RecipeReader<T>({ apply, judged, setStale, retryAsks }));
  const [reader] = useState<RecipeReaderControls<T>>(() => ({ read: (load) => instance.read(load), clear: () => instance.clear() }));
  useEffect(() => { instance.setCallbacks(apply, judged); });
  useEffect(() => {
    const handlers = [[SYNCED_EVENT, () => instance.syncPass()], [RECIPE_SELECTIONS_EVENT, () => instance.syncPass()],
      [RECIPE_AVOID_CHANGED, () => instance.signal()], ["online", () => instance.online()]] as const;
    for (const [ev, fn] of handlers) window.addEventListener(ev, fn);
    return () => { for (const [ev, fn] of handlers) window.removeEventListener(ev, fn); instance.clear(); };
  }, [instance]);
  return { reader, stale };
}
