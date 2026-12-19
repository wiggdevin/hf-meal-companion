"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import { accountFetch, accountHandle, accountJson, assertCurrent, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { ASSISTANT_NAME } from "@/lib/brand";
import { AvoidFoods } from "@/components/MyFoods";
import type { Food } from "@/lib/foods";
import { searchCatalogRecipes, getCatalogRecipe } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import RecipePlanFlow from "@/components/RecipePlanFlow";
import { saveItemOverride } from "@/lib/plan-day-client";
import { SYNCED_EVENT, syncOnce } from "@/lib/sync/client";
import { allOps } from "@/lib/sync/idb";
import { loadStore } from "@/lib/store";
import type { SlotId } from "@/lib/types";
import { SLOT_LABELS } from "@/lib/meals";
import { similarRecipeOptions } from "@/lib/foods/impact-ranking";
import { postTurn } from "@/lib/coach-client";
import { matchesRule, mayHaveSubingredients, type CustomRule } from "@/lib/policy/custom-rules";
import { sameBaseName } from "@/lib/foods/base-name";
import { avoidFoodDbIds } from "@/lib/recipe-catalog/avoid-food-db";

type Instance = { date: string; slot: string; title: string; source: "recipe" | "edited"; matched: string; recipeId?: string };
type Impact = { instances: Instance[]; count: number; complete: boolean; scope: string; checkedFrom: string; q: string; kind: "ingredient" | "cuisine"; catalogFoodId: number | null };
type Badge = { count: number; complete: boolean };
type Badges = { map: Record<string, Badge>; invalid: string[]; error: string | null };
type VerifiedGroup = { instance: Instance; recipes: RecipeCandidate[] };
type SheetMode = { open: boolean; confirmRemove: string | null; selectedKeys: string[]; askText: string };
export type AskCoachPayload = { question: string; affectedIds: string[] };

export const ASK_COACH_MAX_MEALS = 12;
export const ASK_COACH_MAX_QUESTION = 500;
export const ASK_COACH_MAX_TEXT = 2000;
export const FOOD_SETTINGS_ID = "food-settings";
const WRAP = "h-auto max-w-full justify-start whitespace-normal py-2 text-left";
const CHECK_ERR = "Could not check saved future meals. Try again.";
const EMPTY_BADGES: Badges = { map: {}, invalid: [], error: null };
const EMPTY_SHEET: SheetMode = { open: false, confirmRemove: null, selectedKeys: [], askText: "" };
const keyOf = (item: Instance) => `${item.date}:${item.slot}`;
const errText = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

export function askCoachText(input: {
  question?: string; items: { date: string; slot: string; title: string }[];
  options: { date: string; slot: string; names: string[] }[]; kind: "ingredient" | "cuisine"; excluded: string;
}): string {
  const ids = input.items.map((item) => `${item.date}:${item.slot}`).join(", ");
  const head = input.question ? `${input.question}\n\nThis is about these exact future plan instances (${ids}): `
    : "Suggest similar meal replacements for these exact future plan instances: ";
  const build = (titleMax: number, optionRows: number) => {
    const sel = input.items.map((i) => `${i.date} ${i.slot}${titleMax > 0 ? `: ${i.title.slice(0, titleMax)}` : ""}`).join("; ");
    const kept = input.options.slice(0, optionRows).map((r) =>
      `${r.date} ${r.slot}: ${r.names.slice(0, 2).map((n) => n.slice(0, 80)).join(", ") || "none found"}`);
    const omitted = input.options.length - kept.length;
    const verified = [...kept, ...(omitted ? [`${omitted} more not listed`] : [])].join("; ");
    return `${head}${sel}. The excluded ${input.kind} is ${input.excluded.slice(0, 80)}. `
      + "Do not change the plan. Current policy-eligible catalog options, filtered for that "
      + `exclusion: ${verified || "none found"}. Use my current food rules. If a replacement cannot be verified, say so.`;
  };
  for (let rows = input.options.length; rows >= 0; rows -= 1) { const t = build(80, rows); if (t.length <= ASK_COACH_MAX_TEXT) return t; }
  for (const titleMax of [40, 20, 0]) { const t = build(titleMax, 0); if (t.length <= ASK_COACH_MAX_TEXT) return t; }
  return build(0, 0).slice(0, ASK_COACH_MAX_TEXT);
}

export const affectedLabel = (badge: { count: number; complete: boolean }, scope?: string): string =>
  badge.count === 0 ? (badge.complete ? "No saved meals affected" : "Check affected meals")
    : `${badge.complete ? badge.count : `${badge.count}+`} affected${scope ? ` ${scope}` : ""}`;

export function askCoachPayload(question: string, affectedIds: readonly string[]): AskCoachPayload | null {
  const text = question.trim();
  return text ? { question: text.slice(0, ASK_COACH_MAX_QUESTION), affectedIds: [...new Set(affectedIds)].slice(0, ASK_COACH_MAX_MEALS) } : null;
}

export function askCapNotice(affected: number, checked: number): string | null {
  const total = checked > 0 ? checked : affected;
  if (total <= ASK_COACH_MAX_MEALS) return null;
  return checked > 0
    ? `Asking about the first ${ASK_COACH_MAX_MEALS} of ${total} selected meals; select fewer to choose which`
    : `Asking about the first ${ASK_COACH_MAX_MEALS} of ${total} affected meals; select specific meals to choose which`;
}

export function instanceWhen(item: { date: string; slot: string }): string {
  const day = new Date(`${item.date}T12:00:00Z`);
  const date = Number.isNaN(day.getTime()) ? item.date
    : day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  return `${date} · ${SLOT_LABELS[item.slot as SlotId] ?? "Meal"}`;
}

export const impactSwipe = (dx: number, dy: number): "remove" | "remix" | null =>
  Math.abs(dx) <= 60 || Math.abs(dx) <= Math.abs(dy) ? null : dx < 0 ? "remove" : "remix";

function conflictsWithIntent(recipe: RecipeCandidate, impact: Pick<Impact, "kind" | "q" | "catalogFoodId">): boolean {
  const rule: CustomRule = { id: "impact", kind: impact.kind, text: impact.q };
  if (impact.kind === "cuisine") return !recipe.cuisine || matchesRule(recipe.cuisine, rule);
  const dbIds = new Set(avoidFoodDbIds([impact.q]));
  return recipe.ingredients.some((i) => sameBaseName(i.name, impact.q) || matchesRule(i.name, rule)
    || (typeof i.foodDbId === "string" && dbIds.has(i.foodDbId)) || mayHaveSubingredients(i.name));
}

export const impactRecipeOptions = (
  current: Pick<RecipeCandidate, "name" | "cuisine" | "dishTags" | "totalMinutes">,
  options: readonly RecipeCandidate[], impact: Pick<Impact, "kind" | "q" | "catalogFoodId">, excludedRecipeId?: string,
): RecipeCandidate[] => similarRecipeOptions(current, options.filter((r) => !conflictsWithIntent(r, impact)), excludedRecipeId);

export default function AvoidImpact() {
  const [form, setForm] = useState<{ q: string; kind: "ingredient" | "cuisine"; cid: number | null }>({ q: "", kind: "ingredient", cid: null });
  const [badges, setBadges] = useState<Badges>(EMPTY_BADGES);
  const [sheet, setSheet] = useState<SheetMode>(EMPTY_SHEET);
  const [result, setResult] = useState<Impact | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error: string | null; notice: string | null }>({ error: null, notice: null });
  const [replacements, setReplacements] = useState<VerifiedGroup | null>(null);
  const [flow, setFlow] = useState<{ instance: Instance; recipe: RecipeCandidate } | null>(null);
  const [coachIdeas, setCoachIdeas] = useState<{ keys: string[]; names: string[]; reply: string } | null>(null);
  const [verifiedOptions, setVerifiedOptions] = useState<VerifiedGroup[] | null>(null);
  const touch = useRef<{ key: string; x: number; y: number } | null>(null);
  const badgeGen = useRef(0);
  const reqSeq = useRef(0);
  const setError = (error: string | null) => setFeedback((f) => ({ ...f, error }));
  const setNotice = (notice: string | null) => setFeedback((f) => ({ ...f, notice }));

  async function refreshBadges() {
    const gen = ++badgeGen.current;
    let h: AccountHandle;
    try { h = accountHandle(); } catch { setBadges(EMPTY_BADGES); return; }
    const all = Object.values(loadStore().foods).filter((f) => f.status === "avoid");
    const valid = (f: Food) => f.id.length >= 1 && f.id.length <= 128 && f.name.trim().length >= 2 && f.name.trim().length <= 80;
    const foods = all.filter(valid);
    const invalid = all.filter((f) => !valid(f)).map((f) => f.id);
    if (!foods.length) { setBadges({ map: {}, invalid, error: null }); return; }
    try {
      const map: Record<string, Badge> = {};
      for (let i = 0; i < foods.length; i += 100) {
        const res = await accountFetch(h, "/api/foods/avoid-impact", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ foods: foods.slice(i, i + 100).map((f) => ({ id: f.id, name: f.name, ...(typeof f.catalogFoodId === "number" && f.catalogFoodId > 0 ? { catalogFoodId: f.catalogFoodId } : {}) })) }),
        }, { budget: "search" });
        if (!res.ok) throw new Error("Could not check saved future meals.");
        Object.assign(map, (await accountJson<{ byId: Record<string, Badge> }>(h, res)).byId);
      }
      assertCurrent(h);
      if (gen === badgeGen.current) setBadges({ map, invalid, error: null });
    } catch { if (gen === badgeGen.current) setBadges({ map: {}, invalid, error: "Could not check saved future meals." }); }
  }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const genRef = badgeGen;
    const refresh = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => void refreshBadges(), 150); };
    refresh();
    window.addEventListener(SYNCED_EVENT, refresh);
    const offReady = onAccountReady(refresh);
    const offGone = onAccountGone(() => {
      ++badgeGen.current; ++reqSeq.current;
      setBadges(EMPTY_BADGES); setSheet(EMPTY_SHEET); setResult(null); setBusy(false);
      setFeedback({ error: null, notice: null }); setCoachIdeas(null); setVerifiedOptions(null);
      setReplacements(null); setFlow(null); setForm({ q: "", kind: "ingredient", cid: null });
    });
    return () => { ++genRef.current; if (timer) clearTimeout(timer); window.removeEventListener(SYNCED_EVENT, refresh); offReady(); offGone(); };
  }, []);

  async function readImpact(q = form.q, k = form.kind, h = accountHandle(), cid = form.cid): Promise<Impact> {
    const params = new URLSearchParams({ q: q.trim(), kind: k, ...(typeof cid === "number" && cid > 0 ? { catalogFoodId: String(cid) } : {}) });
    const res = await accountFetch(h, `/api/foods/avoid-impact?${params}`, { cache: "no-store" }, { budget: "search" });
    if (!res.ok) throw new Error(CHECK_ERR);
    return { ...(await accountJson<Omit<Impact, "q" | "kind" | "catalogFoodId">>(h, res)), q: q.trim(), kind: k, catalogFoodId: cid };
  }

  async function runBusy(work: (h: AccountHandle, req: number) => Promise<void>, fallback: string, opts?: { clearNotice?: boolean; guardSeq?: boolean }): Promise<boolean> {
    const h = accountHandle();
    const req = opts?.guardSeq ? ++reqSeq.current : reqSeq.current;
    const active = () => isCurrent(h) && (!opts?.guardSeq || req === reqSeq.current);
    setBusy(true); setFeedback((f) => ({ error: null, notice: opts?.clearNotice ? null : f.notice }));
    try { await work(h, req); return true; }
    catch (cause) { if (active()) setError(errText(cause, fallback)); return false; }
    finally { if (active()) setBusy(false); }
  }

  const check = () => form.q.trim().length >= 2 && runBusy(async (h, req) => {
    setResult(null); setVerifiedOptions(null);
    const impact = await readImpact(form.q, form.kind, h);
    if (isCurrent(h) && req === reqSeq.current) setResult(impact);
  }, "Could not check future meals.", { guardSeq: true });

  const refreshAfterPlan = () => result && runBusy(async (h, req) => {
    setVerifiedOptions(null);
    const fresh = await readImpact(result.q, result.kind, h, result.catalogFoodId);
    if (isCurrent(h) && req === reqSeq.current) { setResult(fresh); setSheet((s) => ({ ...s, selectedKeys: fresh.instances.map(keyOf) })); }
  }, "Could not check future meals.", { guardSeq: true });

  function startFoodCheck(food: Food, clearResult: boolean, openWhenEmpty = true) {
    const h = accountHandle(), req = ++reqSeq.current;
    setForm({ q: food.name, kind: "ingredient", cid: food.catalogFoodId ?? null });
    setError(null); setVerifiedOptions(null); if (clearResult) setResult(null);
    return readImpact(food.name, "ingredient", h, food.catalogFoodId ?? null).then((impact) => {
      if (!isCurrent(h) || req !== reqSeq.current) return;
      setResult(impact);
      if (openWhenEmpty || impact.count || !impact.complete) setSheet((s) => ({ ...s, open: true, selectedKeys: impact.instances.map(keyOf) }));
      else setNotice(`No matching saved future meal was found for ${food.name}.`);
    }).catch(() => { if (isCurrent(h) && req === reqSeq.current) setError(CHECK_ERR); });
  }

  async function onAvoidSaved(food: Food) {
    const h = accountHandle(); await refreshBadges();
    if (isCurrent(h) && food.status === "avoid") await startFoodCheck(food, false, false);
  }

  function renderAvoidStatus(food: Food) {
    if (badges.invalid.includes(food.id)) return <span className="text-caption text-alert">Cannot check this food’s impact. Edit its name to 2–80 characters.</span>;
    const badge = badges.map[food.id];
    if (!badge) return <span className="text-caption text-graphite">{badges.error ? "Couldn’t check" : "Impact check pending"}</span>;
    if (badge.count === 0 && badge.complete) return <span className="text-caption text-muted">No saved meals affected</span>;
    const aria = badge.count === 0 ? `Check affected saved future meals for ${food.name}`
      : `${badge.complete ? badge.count : `${badge.count} or more`} affected saved future meals for ${food.name}`;
    return <button type="button" aria-label={aria} onClick={() => void startFoodCheck(food, true)} className="tap min-h-11 rounded-xl border border-alert/20 bg-alert/5 px-3 text-caption text-alert">{affectedLabel(badge)}</button>;
  }

  async function loadReplacementOptions(items: Instance[], impact: Impact, h: AccountHandle): Promise<VerifiedGroup[]> {
    const found = await searchCatalogRecipes({ query: "", limit: 64 }, new AbortController().signal); assertCurrent(h);
    const ids = [...new Set(items.flatMap((i) => (i.recipeId ? [i.recipeId] : [])))];
    const details = await Promise.all(ids.map(async (id) => { try { return [id, await getCatalogRecipe(id)] as const; } catch { return null; } })); assertCurrent(h);
    const byId = new Map(details.filter((d): d is readonly [string, RecipeCandidate] => d !== null));
    return items.map((instance) => ({
      instance,
      recipes: impactRecipeOptions(byId.get(instance.recipeId ?? "") ?? { name: instance.title, cuisine: null, dishTags: [], totalMinutes: null }, found.recipes, impact, instance.recipeId),
    }));
  }

  async function askCoach(items: Instance[], question?: string): Promise<boolean> {
    if (!items.length || !result) return false;
    if (items.length > ASK_COACH_MAX_MEALS) { setError(`Select up to ${ASK_COACH_MAX_MEALS} future meals to ask ${ASSISTANT_NAME} about at once.`); return false; }
    setCoachIdeas(null); setVerifiedOptions(null);
    return runBusy(async (h) => {
      const cur = await readImpact(result.q, result.kind, h, result.catalogFoodId); assertCurrent(h);
      const keys = new Set(cur.instances.map(keyOf));
      if (items.some((i) => !keys.has(keyOf(i)))) throw new Error("A selected meal changed. Refresh the affected list first.");
      const options = await loadReplacementOptions(items, result, h); assertCurrent(h); setVerifiedOptions(options);
      const res = await postTurn({
        threadId: null, messageId: crypto.randomUUID(),
        text: askCoachText({ question, items, kind: result.kind, excluded: result.q, options: options.map(({ instance, recipes }) => ({ date: instance.date, slot: instance.slot, names: recipes.map((r) => r.name) })) }),
      }, { account: h }); assertCurrent(h);
      const rule: CustomRule = { id: "impact", kind: result.kind, text: result.q };
      const names = res.suggestions.filter((s) => s.verdict === "allowed" && !matchesRule(s.name, rule)).map((s) => s.name);
      setCoachIdeas({ keys: items.map(keyOf), names, reply: res.messages.findLast((m) => m.role === "assistant")?.content ?? "No response was available." });
    }, `Could not ask ${ASSISTANT_NAME}. Try again.`);
  }

  const remove = (item: Instance) => result && runBusy(async (h) => {
    if (!/^meal-[1-6]$/.test(item.slot)) throw new Error("This meal slot cannot be edited here.");
    if ((await syncOnce(h)).push.failed) throw new Error("Sync your plans before changing this meal."); assertCurrent(h);
    const cur = await readImpact(result.q, result.kind, h, result.catalogFoodId); assertCurrent(h);
    if (!cur.instances.some((r) => keyOf(r) === keyOf(item))) throw new Error("This meal changed. Refresh the affected list.");
    const day = loadStore().days[item.date];
    if (day?.eaten?.[item.slot as SlotId] || day?.consumedSlots?.[item.slot as SlotId]) throw new Error("This meal was already eaten and stays in your history.");
    await saveItemOverride(item.date, item.slot as SlotId, { baseMealId: null, components: [], removed: true, cleared: true }); assertCurrent(h);
    const after = await syncOnce(h);
    const pending = (await allOps(h)).some((op) => op.entity === "plan_days" && op.entity_id === item.date); assertCurrent(h);
    setNotice(after.push.failed || pending ? "Removed on this device; server sync is pending." : "Future meal removed. Eaten history is unchanged.");
    setSheet((s) => ({ ...s, confirmRemove: null }));
    try { const refreshed = await readImpact(result.q, result.kind, h, result.catalogFoodId); if (isCurrent(h)) setResult(refreshed); }
    catch { if (isCurrent(h)) setNotice("Future meal removed. Refresh the affected list to check the latest count."); }
  }, "Could not remove this meal.", { clearNotice: true });

  const remix = (item: Instance) => result && runBusy(async (h) => {
    const [{ recipes }] = await loadReplacementOptions([item], result, h); assertCurrent(h);
    setReplacements({ instance: item, recipes });
    if (!recipes.length) setNotice("No verified replacement recipe is ready under your current rules.");
  }, "Could not check replacement recipes.", { clearNotice: true });

  const edit = (item: Instance) => {
    if (!result) return;
    if (!item.recipeId) { setNotice("This edited meal has no recipe to reopen. Choose a verified replacement instead."); return; }
    void runBusy(async (h) => {
      const recipe = await getCatalogRecipe(item.recipeId!); assertCurrent(h);
      if (recipe.eligibility.status !== "eligible" || conflictsWithIntent(recipe, result)) throw new Error("This recipe conflicts with the checked exclusion. Choose a replacement.");
      setFlow({ instance: item, recipe });
    }, "Could not edit this meal.");
  };

  const resetQuery = (kind: "ingredient" | "cuisine", q: string) => { ++reqSeq.current; setForm({ q, kind, cid: null }); setBusy(false); setResult(null); };
  const capNotice = result && sheet.askText.trim() ? askCapNotice(result.instances.length, sheet.selectedKeys.length) : null;
  const pickRecipe = (instance: Instance, recipe: RecipeCandidate, clearRepl: boolean) => {
    if (clearRepl && result && (recipe.eligibility.status !== "eligible" || conflictsWithIntent(recipe, result))) {
      setError("This replacement conflicts with the checked exclusion. Refresh options."); return;
    }
    setFlow({ instance, recipe }); if (clearRepl) setReplacements(null);
  };

  return (
    <>
      <AvoidFoods renderAvoidStatus={renderAvoidStatus} onAvoidSaved={(food) => void onAvoidSaved(food)} />
      <div className="shell"><section className="surface flex flex-col gap-3 p-4" aria-label="Affected future meals">
        <h2 className="m-0 text-caption font-medium text-charcoal">Affected future meals</h2>
        <p className="m-0 text-caption text-graphite">Check a food or cuisine against saved future meals. Eaten meals stay as recorded.</p>
        <p role="status" className="sr-only">{result ? affectedLabel(result, result.scope) : ""}</p>
        {badges.error && <Notice tone="error" title={badges.error} action={{ label: "Retry", onClick: () => { setBadges((b) => ({ ...b, error: null })); void refreshBadges(); } }} />}
        <div role="group" aria-label="Impact type" className="flex gap-2">
          {(["ingredient", "cuisine"] as const).map((v) => (
            <Button key={v} size="sm" variant={form.kind === v ? "primary" : "tertiary"} aria-pressed={form.kind === v} onClick={() => resetQuery(v, form.q)}>
              {v === "ingredient" ? "Ingredient" : "Cuisine"}
            </Button>
          ))}
        </div>
        <div className="flex gap-2">
          <input aria-label="Food or cuisine to check" value={form.q} className="well min-h-11 min-w-0 flex-1 px-3 text-caption"
            onChange={(e) => resetQuery(form.kind, e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void check(); }} />
          <Button variant="secondary" disabled={form.q.trim().length < 2} status={busy ? "pending" : undefined} onClick={() => void check()}>Check</Button>
        </div>
        {!(sheet.open && result) && feedback.error && <Notice tone="error" title={feedback.error} />}
        {!(sheet.open && result) && feedback.notice && <Notice tone="attention" title={feedback.notice} />}
        {result && <>
          {result.count === 0 && result.complete ? <Notice tone="neutral" title={affectedLabel(result)} />
            : <Button variant="danger" className="self-start" onClick={() => setSheet((s) => ({ ...s, open: true, selectedKeys: result.instances.map(keyOf) }))}>{affectedLabel(result, result.scope)}</Button>}
          {!result.complete && <Notice tone="attention" title="Some saved ingredients, swaps or edits could not be classified; this is a lower bound." />}
        </>}
        <AnimatePresence>
          {sheet.open && result && (
            <Sheet key="affected" title="Affected saved meals" onClose={() => setSheet((s) => ({ ...s, open: false }))}
              subtitle="These are future saved instances. Existing intake history is unchanged.">
              <div className="flex min-w-0 flex-col">
                <p className="text-caption text-graphite">Select exact meals to ask {ASSISTANT_NAME} about. Suggestions do not change the plan.</p>
                {feedback.error && <Notice tone="error" title={feedback.error} />}
                {feedback.notice && <Notice tone="attention" title={feedback.notice} />}
                {!result.instances.length && <Notice tone="neutral" title={result.complete ? "No saved future meal matched." : "No verified match found; some saved meals could not be checked."} />}
                {result.instances.map((item) => {
                  const key = keyOf(item);
                  return (
                    <div key={key} className="well my-2 flex flex-col gap-2 rounded-xl p-3 text-caption"
                      onTouchCancel={() => { touch.current = null; }}
                      onTouchStart={(e) => { const p = e.touches[0]; touch.current = p ? { key, x: p.clientX, y: p.clientY } : null; }}
                      onTouchEnd={(e) => {
                        const start = touch.current; touch.current = null; const p = e.changedTouches[0];
                        if (start?.key !== key || !p) return;
                        const action = impactSwipe(p.clientX - start.x, p.clientY - start.y);
                        if (action === "remove") setSheet((s) => ({ ...s, confirmRemove: key }));
                        if (action === "remix") void remix(item);
                      }}>
                      <strong>{instanceWhen(item)} · {item.title}</strong>
                      <span>Matched {item.matched}</span>
                      <label className="flex min-h-11 items-center gap-2">
                        <input type="checkbox" checked={sheet.selectedKeys.includes(key)} onChange={(e) => setSheet((s) => ({
                          ...s, selectedKeys: e.target.checked ? [...new Set([...s.selectedKeys, key])] : s.selectedKeys.filter((k) => k !== key),
                        }))} />
                        Ask {ASSISTANT_NAME} about this meal
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button variant="tertiary" size="sm" disabled={busy} onClick={() => setSheet((s) => ({ ...s, confirmRemove: key }))}>Remove</Button>
                        <Button variant="tertiary" size="sm" disabled={busy} onClick={() => void remix(item)}>Remix</Button>
                        <Button variant="tertiary" size="sm" disabled={busy} onClick={() => void edit(item)}>Edit</Button>
                      </div>
                      {sheet.confirmRemove === key && (
                        <div role="group" aria-label={`Confirm remove ${item.title}`} className="flex flex-wrap gap-2">
                          <Button variant="danger" size="sm" data-armed="true" disabled={busy} onClick={() => void remove(item)}>Remove future instance</Button>
                          <Button variant="tertiary" size="sm" onClick={() => setSheet((s) => ({ ...s, confirmRemove: null }))}>Cancel</Button>
                        </div>
                      )}
                    </div>
                  );
                })}
                <Button variant="secondary" disabled={!sheet.selectedKeys.length} status={busy ? "pending" : undefined} className={WRAP}
                  onClick={() => void askCoach(result.instances.filter((i) => sheet.selectedKeys.includes(keyOf(i))))}>{`Ask ${ASSISTANT_NAME} about selected`}</Button>
                <div className="my-3 flex flex-col gap-2">
                  <label className="flex flex-col gap-1.5 text-caption">
                    <span>Ask {ASSISTANT_NAME} about these meals</span>
                    <textarea value={sheet.askText} rows={3} maxLength={ASK_COACH_MAX_QUESTION} disabled={busy} placeholder="In your own words"
                      onChange={(e) => setSheet((s) => ({ ...s, askText: e.target.value }))}
                      className="well min-h-11 px-3 py-2 text-caption outline-none disabled:opacity-40" />
                  </label>
                  <Button variant="secondary" className="self-start" disabled={busy || !sheet.askText.trim()}
                    onClick={async () => {
                      const payload = askCoachPayload(sheet.askText, sheet.selectedKeys.length ? sheet.selectedKeys : result.instances.map(keyOf));
                      if (!payload) return;
                      const items = payload.affectedIds.flatMap((id) => result.instances.filter((i) => keyOf(i) === id));
                      if (await askCoach(items, payload.question)) setSheet((s) => ({ ...s, askText: "" }));
                    }}>Send to {ASSISTANT_NAME}</Button>
                  {capNotice && <p className="m-0 text-caption text-graphite">{capNotice}</p>}
                </div>
                {verifiedOptions && (
                  <div className="well my-3 flex flex-col gap-3 rounded-xl p-3 text-caption" aria-label="Verified recipe options for selected meals">
                    <strong>Verified recipe options</strong>
                    {verifiedOptions.map(({ instance, recipes }) => (
                      <div key={keyOf(instance)} className="flex flex-col gap-2">
                        <span>{instanceWhen(instance)} · {instance.title}</span>
                        {recipes.length ? recipes.map((r) => (
                          <Button variant="tertiary" block key={r.revisionId} className={WRAP} onClick={() => pickRecipe(instance, r, false)}>
                            Review {r.name} for this meal
                          </Button>
                        )) : <span>No verified catalog replacement found for this meal.</span>}
                      </div>
                    ))}
                    <p className="m-0">Review the portion and accept to change a future meal. No plan changed here.</p>
                  </div>
                )}
                {coachIdeas && (
                  <div className="well my-3 rounded-xl p-3 text-caption" role="status">
                    <strong>{ASSISTANT_NAME} on {coachIdeas.keys.map((k) => { const item = result.instances.find((r) => keyOf(r) === k); return item ? instanceWhen(item) : null; }).filter(Boolean).join(", ") || "the selected meals"}</strong>
                    <p className="whitespace-pre-wrap">{coachIdeas.reply}</p>
                    {coachIdeas.names.length > 0 && <p>Food ideas to review: {coachIdeas.names.join(", ")}.</p>}
                    <p>These ideas are not verified against an unsaved exclusion. Save the rule and review any idea through Remix before changing a future meal. No plan changed here.</p>
                  </div>
                )}
                {replacements && (
                  <div className="my-3 flex flex-col gap-2" aria-label="Replacement recipes to review">
                    <h4 className="m-0 text-caption">Similar options for {instanceWhen(replacements.instance)}</h4>
                    {replacements.recipes.map((r) => (
                      <Button variant="tertiary" block key={r.revisionId} className={WRAP} onClick={() => pickRecipe(replacements.instance, r, true)}>
                        {r.name} · {r.totalMinutes ?? "time unknown"} min
                      </Button>
                    ))}
                  </div>
                )}
                <p className="text-caption text-graphite">Save a new exclusion before accepting a replacement so the server can enforce it.</p>
                {flow && <RecipePlanFlow recipe={flow.recipe} initialDate={flow.instance.date} initialSlotId={flow.instance.slot}
                  onClose={() => setFlow(null)} onPlanned={() => { setFlow(null); void refreshAfterPlan(); }} />}
                <Button variant="tertiary" onClick={() => {
                  setSheet((s) => ({ ...s, open: false }));
                  setTimeout(() => {
                    const target = document.getElementById(FOOD_SETTINGS_ID); if (!target) return;
                    target.focus({ preventScroll: true });
                    target.scrollIntoView({ behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
                  }, 300);
                }}>Edit food settings</Button>
              </div>
            </Sheet>
          )}
        </AnimatePresence>
      </section></div>
    </>
  );
}
