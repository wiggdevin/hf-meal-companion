"use client";
import { useEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import StepBudget from "@/components/shopping/build/StepBudget";
import StepStores, { type PlacesPort } from "@/components/shopping/build/StepStores";
import styles from "@/components/shopping/build/build.module.css";
import { ChipGroup, errMsg } from "@/components/shopping/shared";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import CardFrame from "@/components/ui/CardFrame";
import CloseButton from "@/components/ui/CloseButton";
import Field from "@/components/ui/Field";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import Tag from "@/components/ui/Tag";
import { shoppingAnswerStatus } from "@/lib/shopping-client";
import { sourceLabel, type BuildCandidate } from "@/lib/shopping/build-candidates";
import { BUILD_STEPS, buildReducer, canSwapMeals, deckCounter, deckDone, initialBuildState, MAX_MEAL_ROUNDS,
  newSaveProgress, noMeals, planDraftProblem, previewInput, runSave, savePlan, saveSummary, saveTarget,
  STEP_LABEL, TITLE_MAX, yesIngredients, type MealCard, type SaveDeps, type SaveProgress } from "@/lib/shopping/build-flow";
import { draftProblem, type ShoppingDraft, type ShoppingPreviewInput } from "@/lib/shopping/contracts";
import { shoppingRange } from "@/lib/shopping/labels";
import type { Provenance } from "@/lib/types";

export type DeckLoad = { cards: BuildCandidate[]; leftOutByRules: number; total: number; unnamed?: number; provenance: Provenance };
export type BuildFlowPorts = {
  loadDeck: () => Promise<DeckLoad>;
  preview: (input: ShoppingPreviewInput) => Promise<{ previewId: string; cards: MealCard[] }>;
  save: SaveDeps; places?: PlacesPort;
};
type SaveStatus = { kind: "idle" } | { kind: "saving" } | { kind: "partial"; failed: string[] } | { kind: "error"; message: string };
export const LIST_SAVED_EVENT = "shopping-list-saved";
export const RECIPE_PLAN_ACCEPTED_EVENT = "recipe-plan-accepted";

const fmtMeal = (c: MealCard) => {
  const d = new Date(`${c.date}T12:00:00Z`);
  const day = Number.isNaN(d.getTime()) ? c.date
    : new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(d);
  return [day, c.slotId.replace(/^meal-(\d+)$/, "Meal $1"),
    c.kcal !== null ? `${Math.round(c.kcal)} kcal` : null,
    c.proteinG !== null ? `P ${Math.round(c.proteinG)} g` : null].filter(Boolean).join(" · ");
};

function PlanDaysEditor({ draft: start, mealCount, onCancel, onPlan }: {
  draft: ShoppingDraft; mealCount: number; onCancel: () => void; onPlan: (d: ShoppingDraft) => void;
}) {
  const [d, setD] = useState(start);
  const problem = draftProblem(d) ?? planDraftProblem(d);
  const slots = Array.from({ length: Math.min(6, Math.max(1, mealCount)) }, (_, i) => ({ value: `meal-${i + 1}`, label: `Meal ${i + 1}` }));
  return <div className="flex flex-col gap-2">
    <div className="grid grid-cols-2 gap-2">
      <Field id="build-from" label="From" type="date" value={d.startDate} onChange={(e) => setD({ ...d, startDate: e.target.value })} />
      <Field id="build-to" label="Through" type="date" value={d.endDate} onChange={(e) => setD({ ...d, endDate: e.target.value })} />
    </div>
    <ChipGroup label="Meals to plan" options={slots} selected={(s) => d.mealCoverage.includes(s)}
      onPick={(s) => setD({ ...d, mealCoverage: d.mealCoverage.includes(s)
        ? d.mealCoverage.filter((v) => v !== s) : [...d.mealCoverage, s].sort() })} />
    {problem && <p className="m-0 text-caption text-alert">{problem}</p>}
    <div className="flex flex-wrap gap-2"><Button variant="tertiary" onClick={onCancel}>Cancel</Button>
      <Button variant="primary" disabled={problem !== null} onClick={() => onPlan(d)}>Plan these days</Button></div>
  </div>;
}

/** Five-step inline list builder: Budget -> Foods -> Meals -> Stores -> Save. */
export default function BuildFlow({ accountId, countryCode, mealCount, initialDraft, ports, onClose, onSaved, closeRef }: {
  accountId: string; countryCode: string | null; mealCount: number; initialDraft: ShoppingDraft;
  ports: BuildFlowPorts; onClose: () => void; onSaved: (periodId: string) => void;
  /** The host sheet's X, scrim and Escape close through this, so they follow the flow's own Close button. */
  closeRef?: RefObject<(() => void) | null>;
}) {
  const [state, dispatch] = useReducer(buildReducer, initialDraft, initialBuildState);
  const [deckError, setDeckError] = useState(false); const [editing, setEditing] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>({ kind: "idle" });
  const progress = useRef<SaveProgress | null>(null); const portsRef = useRef(ports);
  const inputRef = useRef(previewInput(state)); const live = useRef(true);
  const stepIndex = BUILD_STEPS.indexOf(state.step);
  const saved = saveStatus.kind === "partial"; const saving = saveStatus.kind === "saving";
  useEffect(() => { portsRef.current = ports; }, [ports]);
  useEffect(() => { inputRef.current = previewInput(state); });
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    void portsRef.current.loadDeck().then(
      (deck) => { if (live.current) dispatch({ type: "deck-loaded", ...deck }); },
      () => { if (live.current) { setDeckError(true);
        dispatch({ type: "deck-loaded", cards: [], leftOutByRules: 0, total: 0, provenance: { ai: false, source: "app" } }); } },
    );
  }, []);
  const { request, status: mealStatus } = state.meals;
  useEffect(() => {
    if (mealStatus !== "loading") return;
    void portsRef.current.preview(inputRef.current).then(
      (ans) => { if (live.current) dispatch({ type: "preview-loaded", request, ...ans }); },
      (c: unknown) => { if (live.current) dispatch({ type: "preview-failed", request,
        message: errMsg(c, "Meals could not be planned. Try again.") }); },
    );
  }, [request, mealStatus]);

  const announce = (periodId: string) => {
    window.dispatchEvent(new Event(RECIPE_PLAN_ACCEPTED_EVENT));
    window.dispatchEvent(new CustomEvent(LIST_SAVED_EVENT, { detail: { periodId } }));
  };
  async function save() {
    if (saving) return;
    const plan = savePlan(state);
    if (!plan) { setSaveStatus({ kind: "error", message: "Plan the meals first." }); return; }
    const deps = portsRef.current.save; const fresh = progress.current ?? newSaveProgress(deps.newId);
    progress.current = fresh.period || fresh.sentFor ? fresh : { ...fresh, sentFor: saveTarget(plan) };
    setSaveStatus({ kind: "saving" });
    try {
      const res = await runSave(plan, progress.current, deps); progress.current = res.progress;
      if (!live.current) return;
      const periodId = res.progress.period!.id;
      if (res.status === "done") { announce(periodId); onSaved(periodId); } else setSaveStatus({ kind: "partial", failed: res.failed });
    } catch (c) {
      // A refused plan made no list, so the next plan may be saved. A lost answer keeps the guard in runSave.
      const refused = [404, 409, 422].includes(shoppingAnswerStatus(c) ?? 0);
      if (refused) progress.current = null;
      if (live.current) setSaveStatus({ kind: "error", message: refused && plan.previewId
        ? "This plan is out of date. Tap Change days to plan again." : errMsg(c, "The list did not save. Try again.") });
    }
  }
  const close = () => {
    if (saving) return;
    const id = progress.current?.period?.id;
    if (saved && id) announce(id);
    onClose();
  };
  useEffect(() => {
    if (!closeRef) return;
    closeRef.current = close;
    return () => { closeRef.current = null; };
  });
  const deckView = (label: string, done: boolean, counter: string, name: string,
    title: ReactNode, meta: ReactNode, detail: ReactNode, doneNode: ReactNode) => done ? doneNode : (
    <div className="flex flex-col gap-3" role="group" aria-label={label}>
      <p className="m-0 text-caption text-muted" aria-live="polite">{counter}</p>
      <CardFrame size="sm" title={title} titleAs="h3" meta={meta} className={styles.deckCard}>{detail}</CardFrame>
      <div className={styles.answers}>
        <Button variant="secondary" size="lg" onClick={() => dispatch({ type: "answer", answer: "no" })}
          aria-label={`No to ${name}`}>No</Button>
        <Button variant="primary" size="lg" onClick={() => dispatch({ type: "answer", answer: "yes" })}
          aria-label={`Yes to ${name}`}>Yes</Button>
      </div>
      <Button variant="ghost" className="self-start" onClick={() => dispatch({ type: "yes-to-rest" })}>Yes to the rest</Button>
    </div>
  );
  const editor = <PlanDaysEditor draft={state.draft} mealCount={mealCount} onCancel={() => setEditing(false)}
    onPlan={(draft) => { setEditing(false); dispatch({ type: "edit-plan", draft }); }} />;

  let body: ReactNode = null;
  if (state.step === "budget") {
    body = <StepBudget amount={state.draft.budgetAmount} currency={state.draft.currency} countryCode={countryCode}
      priceMode={state.draft.priceMode} onSkip={() => dispatch({ type: "skip" })}
      onNext={(amount, currency, priceMode) => { dispatch({ type: "budget", amount, currency, priceMode }); dispatch({ type: "next" }); }} />;
  } else if (state.step === "ingredients") {
    const dk = state.ingredients; const c = dk.cards[dk.index]; const done = deckDone(dk);
    body = dk.status === "loading" ? <p role="status" className="m-0 text-caption text-muted">Finding your foods…</p> : <>
      {deckError && <Notice tone="error" title="Your foods could not load. You can still plan meals." />}
      {dk.unnamed > 0 && <p className="m-0 text-caption text-muted">{dk.unnamed} recipe {dk.unnamed === 1 ? "ingredient" : "ingredients"}{" "}
        could not be named on this phone, so {dk.unnamed === 1 ? "it is" : "they are"} not shown.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-body font-semibold text-charcoal">Foods for your list</h3>
        {dk.provenance.ai ? <Tag tone="neutral" data-ai-label="jev"><span aria-hidden="true">AI ranked</span>
          <span className="sr-only">Ranked by AI</span></Tag> : <span className="text-caption text-muted">In your usual order</span>}
      </div>
      {dk.leftOutByRules > 0 && <p className="m-0 text-caption text-muted">{dk.leftOutByRules} left out by your food rules</p>}
      {!dk.cards.length ? <p className="m-0 text-body text-muted">No foods to offer yet. Favorite a few foods, or go on to meals.</p>
        : deckView("Foods for your list", done, deckCounter(dk), c?.name ?? "", c?.name, c ? sourceLabel(c) : undefined,
          c?.ruleMark ? <RuleMark mark={c.ruleMark} /> : undefined,
          <p className="m-0 text-body text-charcoal">{yesIngredients(state).length} of {dk.cards.length} foods on your list.</p>)}
      {done && <Button variant="primary" className="self-start" onClick={() => dispatch({ type: "next" })}>Next: meals</Button>}
    </>;
  } else if (state.step === "meals") {
    const m = state.meals; const c = m.cards[m.index]; const no = noMeals(state).length;
    const done = deckDone(m); const canSwap = canSwapMeals(state); const foods = yesIngredients(state).length;
    body = m.status === "loading" || m.status === "idle"
      ? <p role="status" className="m-0 text-caption text-muted">{m.rounds > 0 ? "Finding other meals…" : "Planning meals for these days…"}</p>
      : m.status === "error" ? <>
        <Notice tone="attention" title="Meals couldn't be planned.">{m.error}</Notice>
        {editing ? editor : <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => dispatch({ type: "foods-only" })}>Save just your foods</Button>
          <Button variant="tertiary" onClick={() => setEditing(true)}>Change days or meals</Button>
          <Button variant="ghost" onClick={() => dispatch({ type: "retry-preview" })}>Try again</Button></div>}
        <p className="m-0 text-caption text-muted">{!foods ? "No foods picked yet. The list starts empty."
          : `${foods} ${foods === 1 ? "food" : "foods"} go on the list.`}</p>
      </> : <>
        <h3 className="m-0 text-body font-semibold text-charcoal">Meals for these days</h3>
        {!m.cards.length ? <p className="m-0 text-body text-muted">No meals fit these days yet. Your foods still go on the list.</p>
          : deckView("Meals for these days", done, deckCounter(m), c?.name ?? "", c?.name, c ? fmtMeal(c) : undefined, undefined,
            <p className="m-0 text-body text-charcoal">
              {!no ? `All ${m.cards.length} meals planned.` : `${no} of ${m.cards.length} meals marked No.`}</p>)}
        {done && !no && <Button variant="primary" className="self-start" onClick={() => dispatch({ type: "next" })}>Next: stores</Button>}
        {done && no > 0 && <div className="flex flex-col gap-2">
          <p className="m-0 text-caption text-muted">{canSwap ? `Swap ${no === 1 ? "it" : "them"} for other meals, or keep these.`
            : m.rounds >= MAX_MEAL_ROUNDS ? `No more swaps after ${MAX_MEAL_ROUNDS} rounds. These meals stay on the plan.`
              : `${no === 1 ? "That meal is" : "Those meals are"} also on a day you kept, so ${no === 1 ? "it stays" : "they stay"}.`}</p>
          <div className="flex flex-wrap gap-2"><Button variant="tertiary" onClick={() => dispatch({ type: "keep-these" })}>Keep these</Button>
            {canSwap && <Button variant="primary" onClick={() => dispatch({ type: "swap-no-meals" })}>Find other meals</Button>}</div>
        </div>}
      </>;
  } else if (state.step === "stores") {
    body = <StepStores accountId={accountId} countryCode={countryCode} picked={state.stores} places={ports.places}
      onToggle={(store) => dispatch({ type: "toggle-store", store })}
      onNext={() => dispatch({ type: "next" })} onSkip={() => dispatch({ type: "skip" })} />;
  } else {
    const missing = saveStatus.kind === "partial" ? saveStatus.failed.filter((n) => n !== "title") : [];
    body = <>
      <div className="flex flex-wrap items-center gap-2"><h3 className="m-0 text-body font-semibold text-charcoal">Save your list</h3></div>
      <Field id="build-title" label="List name" value={state.title} maxLength={TITLE_MAX} disabled={saving || saved}
        onChange={(e) => dispatch({ type: "title", title: e.target.value })} />
      {!editing ? <div className="flex items-center justify-between gap-2">
        <p className="m-0 min-w-0 truncate text-body text-charcoal">{shoppingRange(state.draft.startDate, state.draft.endDate)}</p>
        {!saved && <Button variant="ghost" onClick={() => setEditing(true)} disabled={saving}>
          {state.meals.skipped ? "Plan meals" : "Change days"}</Button>}</div> : editor}
      <p className="m-0 text-body font-semibold text-charcoal">{saveSummary(state)}</p>
      {state.stores.length > 0 && <p className="m-0 truncate text-caption text-muted">{state.stores.map((s) => s.name).join(", ")}</p>}
      {saveStatus.kind === "error" && <Notice tone="error" title={saveStatus.message} />}
      {saved && <Notice tone="attention" title="Your list is saved, but a few things did not finish.">
        {missing.length ? `Not added yet: ${missing.join(", ")}.` : "The name did not save yet."}</Notice>}
      {!editing && <Button variant="primary" size="lg" block onClick={() => void save()} status={saving ? "pending" : undefined}
        disabled={saving}>{saved ? "Finish saving" : "Save list"}</Button>}
    </>;
  }

  return <div className="flex flex-col gap-3">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2"><p className="m-0 text-caption text-muted" aria-live="polite">
        Step {stepIndex + 1} of {BUILD_STEPS.length} · {STEP_LABEL[state.step]}</p></div>
      <CloseButton disabled={saving} label={saved ? "Close" : "Close without saving"}
        onClick={close} />
    </div>
    <ol className={styles.rail} aria-hidden="true">{BUILD_STEPS.map((s, i) => <li key={s}
      className={`${styles.railStep} ${i < stepIndex ? styles.railDone : ""} ${i === stepIndex ? styles.railCurrent : ""}`} />)}</ol>
    <AutoHeight><div className="flex flex-col gap-3">{body}</div></AutoHeight>
    {stepIndex > 0 && !saving && !saved && <Button variant="ghost" className="self-start"
      onClick={() => { setEditing(false); dispatch({ type: "back" }); }}>Back</Button>}
  </div>;
}
