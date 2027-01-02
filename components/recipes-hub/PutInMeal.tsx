"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { CloseIcon } from "@/components/ui/CloseButton";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { useAvoidChanged } from "@/components/recipes-hub/useAvoidChanged";
import { clearFlightOutcome, flightOutcome, fly, flyingUnder, setFlightOutcome, useFlying } from "@/components/single-flight";
import { spring } from "@/lib/design/motion";
import { AccountChanged, assertCurrent, currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { acceptRecipePlan, previewRecipePlan } from "@/lib/recipe-plan-client";
import { addDays, clock12, dayChoices, dayName, defaultSlot, localDate, slotChoices, slotStateFor,
  type SlotChoice, type SlotPlanStatus } from "@/lib/recipes-hub/put-in-meal";
import { loadAcceptedRecipeSelections } from "@/lib/recipes/accepted-client";
import { displayAmount } from "@/lib/recipes/preview-display";
import { localAvoidMark, phoneRulesKey, recipeRuleInputs } from "@/lib/recipes/recipe-freshness";
import { rulesUncheckedMark } from "@/lib/recipes/rule-mark-wire";
import { useSavedPlanMark, type SavedPlan } from "@/lib/recipes/saved-mark";
import { resolveDay } from "@/lib/resolve";
import type { AcceptedRecipeSelection } from "@/lib/shopping/preview-contract";
import { loadStore } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { todayResolveInputs } from "@/lib/today/resolve-inputs";

export type Placement = { initialDate?: string; initialSlotId?: string; onPlanned?: () => void };
export type MealSlotLive = { selections?: readonly AcceptedRecipeSelection[]; eligibleFoodIds?: ReadonlySet<string> };
type Done = { slot: string; day: string; servings: number; approximate: boolean; plan: SavedPlan };
type Outcome = { kind: "done"; done: Done } | { kind: "error"; error: string; unchecked?: boolean };
const ACCT_CHANGED = "Account changed. Close and reopen.";
const AVOIDED = "Your Avoid list changed. Search again before planning this recipe.";

export function readMealSlots(date: string, live?: MealSlotLive): SlotChoice[] {
  try {
    const store = loadStore(); const hasSel = live?.selections !== undefined;
    const { args } = todayResolveInputs(store, date, {
      eligibleFoodIds: live?.eligibleFoodIds, accepted: hasSel ? { date, rows: live.selections! } : null,
      recipeAccessEnabled: hasSel, ruleReviewReady: store.settings.ruleReviewReady === true,
    });
    return slotChoices(resolveDay(...args).slots);
  } catch { return []; }
}
const estNutr = (r: RecipeCandidate) =>
  Object.values(r.nutritionPerServing).some((v) => v.status === "estimated")
  || r.ingredients.some((i) => Object.values(i.nutrition).some((v) => v.status === "estimated"));
export const placementPrefix = (userId: string | undefined, recipeId: string) =>
  `put-in-meal:${userId ?? "-"}:${recipeId}:`;

/** Inline day/slot picker that previews and accepts a catalog recipe via a single-flight lock. */
export function PutInMealPicker({ recipe, initialDate, initialSlotId, onPlanned, onClose, readSlots,
  loadSelections = loadAcceptedRecipeSelections }: Placement & {
  recipe: RecipeCandidate; onClose?: () => void; readSlots?: (date: string) => SlotChoice[];
  loadSelections?: (start: string, end: string) => Promise<AcceptedRecipeSelection[]>;
}) {
  const [today] = useState(localDate);
  const [opening] = useState(currentAccountOrNull);
  const flights = placementPrefix(opening?.userId, recipe.recipeId);
  const busy = useFlying(flights);
  const avoided = useAvoidChanged(recipe);
  const mounted = useRef(true); const avoidedNow = useRef(avoided);
  useEffect(() => { avoidedNow.current = avoided; }, [avoided]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const days = useMemo(() => dayChoices(today, 7, initialDate), [today, initialDate]);
  const [date, setDate] = useState(initialDate ?? today);
  const [tick, setTick] = useState(0);
  const [manual, setManual] = useState<{ date: string; slotId: string } | null>(null);
  const [err, setErr] = useState<{ msg: string; unchecked: boolean } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [loaded, setLoaded] = useState<{
    key: string; tick: number; status: "ready" | "unknown";
    rows: AcceptedRecipeSelection[]; eligibleFoodIds?: ReadonlySet<string>;
  } | null>(null);
  const ext = readSlots !== undefined;
  const range = useMemo(() => {
    const end = addDays(today, 6);
    return date >= today && date <= end ? { start: today, end } : { start: date, end: date };
  }, [today, date]);
  const rKey = `${range.start}..${range.end}`;
  useEffect(() => {
    if (ext) return;
    const bump = () => setTick((c) => c + 1);
    window.addEventListener("recipe-plan-accepted", bump); window.addEventListener(SYNCED_EVENT, bump);
    return () => { window.removeEventListener("recipe-plan-accepted", bump); window.removeEventListener(SYNCED_EVENT, bump); };
  }, [ext]);
  useEffect(() => {
    if (ext || !opening) return;
    let live = true;
    const elig = loadEligibleLocalFoodIds(opening, loadStore().foods).catch(() => undefined);
    void Promise.all([loadSelections(range.start, range.end), elig]).then(
      ([rows, eligibleFoodIds]) => { if (live && isCurrent(opening)) setLoaded({ key: rKey, tick, status: "ready", rows, eligibleFoodIds }); },
      () => { if (live && isCurrent(opening)) setLoaded({ key: rKey, tick, status: "unknown", rows: [] }); },
    );
    return () => { live = false; };
  }, [ext, opening, loadSelections, range.start, range.end, rKey, tick]);

  const status: SlotPlanStatus = ext ? "ready" : !opening ? "unknown"
    : loaded?.key === rKey && (loaded.tick === tick || loaded.status === "ready") ? loaded.status : "loading";
  const slots = useMemo(() => {
    if (readSlots) return readSlots(date);
    void tick;
    return readMealSlots(date, status === "ready" && loaded
      ? { selections: loaded.rows, eligibleFoodIds: loaded.eligibleFoodIds } : undefined);
  }, [readSlots, date, tick, status, loaded]);
  const prefId = manual?.date === date ? manual.slotId : defaultSlot(slots, date === initialDate ? initialSlotId : null, status);
  const chosen = slots.find((s) => s.slotId === prefId && !s.eaten) ?? null;
  const activeId = chosen?.slotId ?? prefId;
  const placedMark = useSavedPlanMark(done?.plan ?? null, recipe.ingredients);
  useEffect(() => {
    const out = !busy && activeId ? flightOutcome<Outcome>(`${flights}${date}:${activeId}`) : undefined;
    if (!out) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (out.kind === "done") setDone(out.done); else setErr({ msg: out.error, unchecked: out.unchecked === true });
  }, [busy, flights, date, activeId]);
  const when = dayName(date, today);

  async function place(slot: SlotChoice) {
    const key = `${flights}${date}:${slot.slotId}`; const inputs = recipeRuleInputs(); const startRulesKey = phoneRulesKey();
    try {
      if (!opening) throw new AccountChanged();
      assertCurrent(opening);
      const preview = await previewRecipePlan(recipe.recipeId, date, slot.slotId);
      if (!mounted.current) return;
      assertCurrent(opening);
      if (preview.recipe.revisionId !== recipe.revisionId)
        throw new Error("This recipe changed. Refresh the results before planning it.");
      if (!preview.approximateFitAvailable)
        throw new Error("Some nutrition is missing, so a portion can’t be sized here. Try Adjust portion.");
      if (avoidedNow.current || localAvoidMark(recipe.ingredients)) throw new Error(AVOIDED);
      if (phoneRulesKey() !== startRulesKey)
        throw new Error("Your food rules changed. Search again before planning this recipe.");
      const sel = await acceptRecipePlan(recipe.recipeId, preview.previewId, crypto.randomUUID(), !preview.exactFitAvailable);
      if (!isCurrent(opening)) throw new AccountChanged();
      window.dispatchEvent(new Event("recipe-plan-accepted"));
      const res: Done = { slot: slot.label, day: when, servings: preview.servingFraction,
        approximate: !preview.exactFitAvailable, plan: { id: sel?.id, date, ruleMark: sel?.ruleMark ?? null, inputs } };
      setFlightOutcome(key, { kind: "done", done: res } satisfies Outcome);
      if (mounted.current) { setDone(res); onPlanned?.(); }
    } catch (c) {
      const msg = c instanceof AccountChanged ? ACCT_CHANGED : c instanceof Error ? c.message : "That didn’t save. Try again.";
      const unchecked = rulesUncheckedMark(c) !== null;
      setFlightOutcome(key, { kind: "error", error: msg, unchecked } satisfies Outcome);
      if (mounted.current) setErr({ msg, unchecked });
    }
  }
  const chip = (on: boolean) => on ? "btn-primary" : "border border-hairline bg-surface text-charcoal";

  return <section aria-label={`Put ${recipe.name} in a meal`} tabIndex={-1}
    onKeyDown={(e) => { if (e.key === "Escape" && onClose) { e.stopPropagation(); if (!busy) onClose(); } }}
    className="meal-detail-tray flex min-w-0 flex-col gap-3 rounded-3xl p-3">
    <div className="flex items-center justify-between gap-2">
      <p className="eyebrow m-0 text-muted">Put it in a meal</p>
      {onClose && <button type="button" onClick={onClose} aria-label="Close meal picker" disabled={busy}
        className="tap -my-2 -mr-1 flex size-11 items-center justify-center rounded-full text-muted disabled:opacity-40"><CloseIcon /></button>}
    </div>
    {done ? <div className="flex flex-col gap-2"><Notice tone="success" title={<>
      In {done.slot}, {done.day} · {displayAmount(done.servings, 2)} serving{done.servings === 1 ? "" : "s"}
      {done.approximate ? ", approximate" : ""}.</>}
      action={onClose ? { label: "Done", onClick: () => {
        if (activeId) clearFlightOutcome(`${flights}${date}:${activeId}`); onClose(); } } : undefined} />
      <RuleMark mark={placedMark} /></div> : <>
      <div role="group" aria-label="Day" className="-mx-3 flex min-w-0 gap-2 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none]">
        {days.map((d) => <button key={d.date} type="button" aria-pressed={d.date === date} aria-label={d.name} disabled={busy}
          onClick={() => { if (d.date !== date) { setDate(d.date); setErr(null); setManual(null); } }}
          className={`tap flex min-h-14 min-w-13 shrink-0 flex-col items-center justify-center rounded-full px-3 ${chip(d.date === date)}`}>
          <span className="text-tiny leading-tight">{d.label}</span>
          <span className="text-caption font-semibold leading-tight tabular-nums">{d.day}</span>
        </button>)}
      </div>
      {!slots.length ? <Notice tone="neutral" title={<>No meals are laid out for {when} yet.</>} />
        : <div role="group" aria-label="Meal" className="grid grid-cols-2 gap-2">{slots.map((s) => {
          const on = s.slotId === chosen?.slotId; const state = slotStateFor(s, status);
          const rep = status !== "loading" && !s.eaten && Boolean(s.planned);
            const tone = on ? "text-on-primary" : rep ? "text-graphite"
              : status === "ready" && !s.eaten && !s.planned ? "text-sage-ink" : "text-muted";
            return <button key={s.slotId} type="button" aria-pressed={on} disabled={s.eaten || busy || status === "loading"}
              onClick={() => { setManual({ date, slotId: s.slotId }); setErr(null); }}
              className={`tap flex min-h-14 min-w-0 flex-col items-start justify-center gap-0.5 rounded-2xl px-3 py-2 text-left
                disabled:opacity-40 ${chip(on)}`}>
            <span className="flex w-full items-baseline justify-between gap-2 text-caption font-semibold">
              <span>{s.label}</span><span className="text-tiny font-medium tabular-nums">{clock12(s.time)}</span></span>
            <span className={`w-full truncate text-tiny ${tone}`}>{rep ? `Replaces ${state}` : state}</span>
          </button>;
        })}</div>}
      {status !== "loading" && chosen?.planned && <Notice tone="attention" title={<>This replaces {chosen.planned} in {chosen.label}.</>} />}
      {status === "unknown" && <Notice tone="attention"
        title={<>Couldn’t check what’s planned for {when}. Choosing a meal may replace an existing dish.</>}
        action={{ label: "Try again", onClick: () => setTick((c) => c + 1) }} />}
      <p className="m-0 text-tiny text-muted">The portion is sized to that meal’s target{estNutr(recipe) ? " from estimated nutrition" : ""}.</p>
      <Button variant="primary" block disabled={!chosen || busy || avoided || status === "loading"}
        onClick={() => { if (chosen && !avoided && status !== "loading" && !flyingUnder(flights)) {
          setErr(null); void fly(`${flights}${date}:${chosen.slotId}`, () => place(chosen)); } }}>
        {busy ? "Placing…" : status === "loading" ? "Checking meals…" : chosen ? `Put in ${chosen.label}, ${when}` : "Choose a meal"}</Button>
      {avoided && <Notice tone="attention" title={AVOIDED} />}
      {err && <Notice tone={err.unchecked ? "attention" : "error"} title={err.msg} />}
    </>}
  </section>;
}

/** Trigger button and inline spring-expanded PutInMealPicker. */
export default function PutInMeal({ recipe, disabled = false, ...placement }: Placement & { recipe: RecipeCandidate; disabled?: boolean }) {
  const reduce = useReducedMotion(); const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null); const panel = useRef<HTMLDivElement>(null); const opened = useRef(false);
  useEffect(() => {
    if (open) { opened.current = true; panel.current?.querySelector<HTMLElement>("section")?.focus({ preventScroll: true }); }
    else if (opened.current) trigger.current?.focus({ preventScroll: true });
  }, [open]);
  return <div className="flex min-w-0 flex-col"><AnimatePresence initial={false}>
    {open ? <motion.div key="picker" ref={panel} className="min-w-0 overflow-hidden"
      initial={reduce ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
      exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, height: 0 }}
      transition={spring("smooth", reduce)}>
      <PutInMealPicker recipe={recipe} {...placement} onClose={() => setOpen(false)} /></motion.div>
      : <Button key="trigger" ref={trigger} variant="primary" block disabled={disabled} aria-expanded={false}
        onClick={() => setOpen(true)}>Put it in a meal</Button>}
  </AnimatePresence></div>;
}
