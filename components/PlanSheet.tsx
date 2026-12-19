"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import CatalogRecipeResults from "@/components/CatalogRecipeResults";
import Sheet from "@/components/Sheet";
import { cardActionId, composedActions } from "@/components/CoachComposedCard";
import { formatTime } from "@/components/SlotCard";
import { postTurn, type CoachClientTurnResponse } from "@/lib/coach-client";
import { AccountChanged, assertCurrent, currentAccountOrNull, type AccountHandle } from "@/lib/device/account";
import { MEAL_SLOT_IDS, type CoachTurnRequest, type MealSlotId } from "@/lib/coach/types";
import { planTurnFields, type ComponentScope } from "@/components/plan/turn-scope";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { Macros, Provenance, ResolvedSlot } from "@/lib/types";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import { recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { InspireError, inspireFromUrl } from "@/lib/plan/inspire-client";
import { readPlanDocument } from "@/lib/plan/document-client";
import { documentMeal } from "@/lib/plan/document-meal";
import type { DocumentPlanResult } from "@/lib/plan/document-types";
import type { InspireResult, PlanSource } from "@/lib/plan/inspire-types";
import PlanComposer from "@/components/plan/PlanComposer";
import Button from "@/components/ui/Button";
import { ASSISTANT_NAME } from "@/lib/brand";
import { occasionAt } from "@/lib/meals/occasion";
import { composedMealSignalEvents, PLAN_SHEET_RANKING_VERSION } from "@/components/signals/composed-meal-signals";
import { foodSignal, sendFoodSignals } from "@/lib/foods/signals-client";
import { USED_BEFORE } from "@/lib/coach/apply-shared";
import { roomLeftLine } from "@/components/plan/room-left";
import Thinking from "@/components/ui/Thinking";
import Notice from "@/components/ui/Notice";
import PlanSheetHeader from "@/components/plan/PlanSheetHeader";
import { EMPTY_BODY, EMPTY_TITLE, planFailure, replyTone, selectable } from "@/components/plan/plan-notices";
import IdeaCard from "@/components/plan/IdeaCard";
import PhotoResult, { readOf, SwitchLine } from "@/components/plan/PhotoResult";
import { usePlanPhoto, type PhotoSource } from "@/components/plan/usePlanPhoto";
import { usePlaceSlot } from "@/components/plan/usePlaceSlot";
import PanelReview from "@/components/plan/PanelReview";
import DocumentPlan, { DocumentOther } from "@/components/plan/DocumentPlan";
import AiLabel from "@/components/ui/AiLabel";
import PhotoPrivacyNotice from "@/components/ui/PhotoPrivacyNotice";
import {
  inspirePrompt, inspireSource, looksLikeUrl, notAgainList, pickPrompt, rankPicks,
  recipeSearchFor, wishPrompt, type PlanAsk as Ask, type QuickPick,
} from "@/lib/plan/quick-picks";
import { CHIP_OF, capExcludeIds, MAX_STATED_FOODS, type PlanIdeasResponse } from "@/lib/plan/chips";
import { PlanIdeasError, requestPlanIdeas, startChipRun, type ChipRun } from "@/lib/plan/ideas-client";

const isMealSlotId = (id: string): id is MealSlotId => (MEAL_SLOT_IDS as readonly string[]).includes(id);
export const planLabel = (slot: Pick<ResolvedSlot, "slot" | "label">) =>
  slot.slot.startsWith("meal-") ? `Meal ${slot.slot.slice(5)}` : slot.label;
export { planFailure } from "@/components/plan/plan-notices";
export const planPrompt = (slot: string, label: string, date: string, pick: QuickPick = "Choose for me") =>
  pickPrompt(pick, label, slot, date);

type PlanTurn = CoachTurnRequest & { scope?: ComponentScope };

export default function PlanSheet({ date, slot, target, onClose, onPlaced, mode = "plan", onLogged }: {
  date: string; slot: ResolvedSlot; target: Macros | undefined;
  onClose: () => void; onPlaced: () => void; mode?: "plan" | "log"; onLogged?: (filedDate: string) => void;
}) {
  const recipeAccess = useRecipeAccess();
  const [response, setResponse] = useState<CoachClientTurnResponse | null>(null);
  const [ideas, setIdeas] = useState<PlanIdeasResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [onlyEats, setOnlyEats] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAvailable, setRetryAvailable] = useState(false);
  const [draft, setDraft] = useState("");
  const [active, setActive] = useState<QuickPick | null>("Choose for me");
  const [skipped, setSkipped] = useState<string[]>([]);
  const [found, setFound] = useState<InspireResult | null>(null);
  const [doc, setDoc] = useState<((DocumentPlanResult | { kind: "other" }) & { provenance?: Provenance }) | null>(null);
  const [recipes, setRecipes] = useState<{ query: string; list: RecipeCandidate[] } | null>(null);
  const [placingWish, setPlacingWish] = useState<string | null>(null);
  const [openingAccount] = useState(currentAccountOrNull);
  const [tz] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const label = planLabel(slot);
  const mealSlot = isMealSlotId(slot.slot);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const slateId = useMemo(() => crypto.randomUUID(), [response, ideas]);
  const picks = useMemo(() => rankPicks(slot.time, target, date), [slot.time, target, date]);
  const recipesOn = recipeAccess.enabled && slot.slot.startsWith("meal-");
  const threadId = useRef<string | null>(null);
  const pending = useRef<PlanTurn | null>(null);
  const pendingEatsOnly = useRef(false);
  const requestBusy = useRef(false);
  const readingRef = useRef(false);
  const lastAsk = useRef<Ask>({ kind: "pick", pick: "Choose for me" });
  const retryRef = useRef<(() => void) | null>(null);
  const chipRun = useRef<{ timing: ChipRun; serverMs: number } | null>(null);
  const placingMeal = useRef<{ meal: ComposedMeal; tappedAt: Date } | null>(null);
  const logMode = mode === "log";

  function account(): AccountHandle | null {
    try { if (!openingAccount) throw new AccountChanged(); assertCurrent(openingAccount); return openingAccount; }
    catch { onClose(); return null; }
  }

  const photo = usePlanPhoto({
    slot: slot.slot, date, time: slot.time, targetKcal: target?.kcal, onError: setError,
    onAccountChanged: onClose, onLogged: (filed) => { onLogged?.(filed); onClose(); },
  });
  const placer = usePlaceSlot({
    tz, account, onClose,
    onError: (message) => { if (message) placingMeal.current = null; setError(message); },
    onPlaced: () => {
      const placed = placingMeal.current;
      placingMeal.current = null;
      if (placed) sendIdeaSignal("added", placed.meal, placed.tappedAt);
      onPlaced();
    },
  });
  const slotAction = (meal: ComposedMeal, newId: (button: string) => string = () => crypto.randomUUID()) =>
    composedActions(meal, slot.slot, { date, at: slot.time }, newId).slot;

  async function runBusy(
    run: (h: AccountHandle) => Promise<void>, onError: (caught: unknown) => { message: string; retryable: boolean; retry: () => void },
    onAccept?: () => void, guard?: () => boolean,
  ): Promise<boolean> {
    if (requestBusy.current || (guard && !guard())) return false;
    const h = account();
    if (!h) return false;
    requestBusy.current = true; onAccept?.(); setLoading(true); setError(null); setRetryAvailable(false);
    try { await run(h); return true; }
    catch (caught) {
      if (caught instanceof AccountChanged) { onClose(); return false; }
      const f = onError(caught); retryRef.current = f.retry; setError(f.message); setRetryAvailable(f.retryable);
      return false;
    } finally { requestBusy.current = false; setLoading(false); }
  }

  function request(text: string, retry = false, eatsOnly = false, initialPlan = false,
    data: { planSource?: PlanSource; planSkipped?: string[]; onAccept?: () => void } = {}): Promise<boolean> {
    const turn: PlanTurn = retry && pending.current ? pending.current : {
      threadId: threadId.current, messageId: crypto.randomUUID(), text, tz,
      ...planTurnFields(slot.slot, date, initialPlan),
      ...(data.planSource ? { planSource: data.planSource } : {}),
      ...(data.planSkipped?.length ? { planSkipped: data.planSkipped } : {}),
    };
    return runBusy(async (h) => {
      const answer = await postTurn(turn, { account: h });
      assertCurrent(h);
      threadId.current = answer.threadId; pending.current = null;
      setIdeas(null); setResponse(answer); setOnlyEats(pendingEatsOnly.current);
    }, (caught) => ({
      ...planFailure(caught),
      retry: () => { void request(pending.current?.text ?? "", true); },
    }), () => {
      data.onAccept?.(); pending.current = turn;
      if (!retry) pendingEatsOnly.current = eatsOnly;
    });
  }

  function requestIdeas(pick: QuickPick, excludeIds: readonly string[] = [], onAccept?: () => void): Promise<boolean> {
    return runBusy(async (h) => {
      const chip = CHIP_OF[pick];
      const stated = chip === "on_hand"
        ? [...draft.split(","), ...(found?.ingredients ?? [])].map((n) => n.trim().slice(0, 80)).filter(Boolean).slice(0, MAX_STATED_FOODS) : [];
      const body = { chip, slot: slot.slot as MealSlotId, date, zone: tz, ...(excludeIds.length ? { excludeIds: capExcludeIds(excludeIds) } : {}), ...(stated.length ? { stated } : {}) };
      const timing = startChipRun(chip);
      const answer = await requestPlanIdeas(h, body, timing);
      assertCurrent(h);
      chipRun.current = { timing, serverMs: answer.serverMs };
      pendingEatsOnly.current = false; setOnlyEats(false); setResponse(null); setIdeas(answer);
    }, (caught) => ({
      message: caught instanceof PlanIdeasError ? caught.message : "Couldn’t find meal ideas. Try again.",
      retryable: caught instanceof PlanIdeasError ? caught.retryable : true,
      retry: () => { void requestIdeas(pick, excludeIds); },
    }), onAccept, () => isMealSlotId(slot.slot));
  }

  useEffect(() => {
    const run = chipRun.current;
    if (!run || !ideas) return;
    chipRun.current = null;
    run.timing.done(run.serverMs);
  }, [ideas]);

  const { reader: recipeReader, stale: recipesStale } = useRecipeReader<{ query: string; list: RecipeCandidate[] }>({
    apply: setRecipes, judged: (found) => recipesJudgedNow(found.list),
  });

  function findRecipes(ask: Ask) {
    if (!recipesOn) return;
    const search = recipeSearchFor(ask);
    recipeReader.clear(); setRecipes(null);
    if (!search) return;
    const key = JSON.stringify(search);
    void recipeReader.read((signal) => searchCatalogRecipes({ ...search, limit: 3 }, signal).then((r) => ({ query: key, list: r.recipes })));
  }

  function sendAsk(ask: Ask, skippedNow: readonly string[] = [], fresh?: () => void): Promise<boolean> {
    const planSkipped = notAgainList(skippedNow);
    const onAccept = fresh && (() => { lastAsk.current = ask; findRecipes(ask); fresh(); });
    if (ask.kind === "pick" && mealSlot) return requestIdeas(ask.pick, skippedNow, onAccept || undefined);
    if (ask.kind === "pick") return request(pickPrompt(ask.pick, label, slot.slot, date, skippedNow), false, ask.pick === "Use what I have", false, { planSkipped, onAccept });
    if (ask.kind === "wish") return request(wishPrompt(ask.wish, label, slot.slot, date, skippedNow), false, false, false, { planSkipped, onAccept });
    return request(inspirePrompt(ask.found, label, slot.slot, date, skippedNow), false, false, false, { planSource: inspireSource(ask.found), planSkipped, onAccept });
  }

  useEffect(() => {
    if (recipeAccess.loading || logMode) return;
    let live = true;
    queueMicrotask(() => {
      if (!live) return;
      const ask: Ask = { kind: "pick", pick: "Choose for me" };
      const accept = () => { lastAsk.current = ask; findRecipes(ask); };
      if (mealSlot) void requestIdeas("Choose for me", [], accept);
      else void request(planPrompt(slot.slot, label, date), false, false, true, { onAccept: accept });
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, slot.slot, recipeAccess.loading, logMode]);

  const idle = () => !requestBusy.current && !readingRef.current && !photo.busy();
  const clearSelection = () => { setActive(null); setSkipped([]); setFound(null); setDoc(null); };

  function choose(pick: QuickPick) {
    if (!idle()) return;
    void sendAsk({ kind: "pick", pick }, [], () => { setActive(pick); setSkipped([]); setFound(null); setDoc(null); });
  }

  async function readSource(source: PhotoSource | { url: string } | { document: File }, onTaken?: () => void) {
    if (!idle()) return;
    const h = account();
    if (!h || reading || loading) return;
    readingRef.current = true;
    setReading("url" in source ? "Reading that recipe…" : "document" in source ? "Reading your file…" : "Reading your photo…");
    setError(null); setRetryAvailable(false);
    try {
      const result = "url" in source ? await inspireFromUrl(h, source.url, date)
        : "document" in source ? await readPlanDocument(h, source.document, { localDate: date, slot: slot.slot, slotTime: slot.time, targetKcal: target?.kcal })
          : await photo.read(h, source);
      assertCurrent(h);
      if (!result) return;
      if ("document" in source) photo.forget();
      setDoc(null);
      if (result.kind === "meal_plan" || result.kind === "other") { setFound(null); setActive(null); photo.setShown(null); setDoc(result); return; }
      if (result.kind === "plate" || result.kind === "menu") { setFound(null); setActive(null); photo.setShown(result); onTaken?.(); return; }
      photo.setShown(null);
      if (result.ingredients.length === 0 && !result.title) { setError("I couldn’t spot any food there. Try a closer photo or another link."); return; }
      readingRef.current = false; setReading(null);
      const sent = await sendAsk({ kind: "inspire", found: result }, [], () => { setActive(null); setSkipped([]); setFound(result); onTaken?.(); });
      if (!sent && requestBusy.current) setError("Still finding meal ideas. Try that again in a moment.");
    } catch (caught) {
      if (caught instanceof AccountChanged) { onClose(); return; }
      setError(caught instanceof InspireError ? caught.message : "Couldn’t read that. Try again.");
    } finally { readingRef.current = false; setReading(null); }
  }

  function sendIdeaSignal(kind: "added" | "not_this", meal: ComposedMeal, tappedAt: Date = new Date()) {
    const events = composedMealSignalEvents({
      slateId, surface: "plan_sheet", kind, slate: shownIdeas, chosen: meal,
      occasion: occasionAt(slot.time, { slot: slot.slot }), rankingVersion: PLAN_SHEET_RANKING_VERSION,
    });
    if (events.length) void sendFoodSignals(events.map((event) => foodSignal(event, tappedAt))).catch(() => {});
  }

  function place(meal: ComposedMeal) {
    if (!selectable(meal)) return;
    setPlacingWish(meal.wish);
    placingMeal.current = { meal, tappedAt: new Date() };
    const from = (ideas ? null : answer?.id) ?? slateId;
    const card = (ideas?.cards ?? response?.composed ?? []).indexOf(meal);
    void placer.place(slotAction(meal, (button) => cardActionId(from, card, button)), meal.wish, (ideas ? ideas.rules : response?.rules) ?? null);
  }

  const reviewing = photo.review !== null;
  const aside = Boolean(photo.shown || doc || reviewing);
  const skipKey = (meal: ComposedMeal) => (ideas ? meal.ideaId ?? meal.wish : meal.wish);
  const shownIdeas = (ideas?.cards ?? response?.composed ?? []).filter((meal) => selectable(meal) && (!onlyEats || meal.allItemsOnEats === true));
  const choices = aside ? [] : shownIdeas.filter((meal) => !skipped.includes(skipKey(meal)));
  const answer = response?.messages.findLast((message) => message.role === "assistant");
  const reply = ideas ? ideas.message : answer?.content;
  const replyProvenance = ideas?.provenance ?? response?.provenance;
  const busy = loading || Boolean(reading) || placer.placing || photo.logging !== null;
  const tone = replyTone(reply);
  const empty = !loading && Boolean(response || ideas) && !aside && choices.length === 0;

  function skip(meal: ComposedMeal) {
    if (!idle()) return;
    const next = [...skipped, skipKey(meal)];
    setSkipped(next);
    sendIdeaSignal("not_this", meal);
    if (choices.length === 1) void sendAsk(lastAsk.current, next);
  }

  function logOnce(run: (h: AccountHandle) => void) {
    if (!idle()) return;
    const h = account();
    if (h) run(h);
  }

  function submit() {
    const entered = draft.trim();
    if (!entered || busy || !idle()) return;
    const clear = () => setDraft((cur) => (cur.trim() === entered ? "" : cur));
    if (logMode) { logOnce((h) => { void photo.reviewText(h, entered); }); return; }
    if (looksLikeUrl(entered)) { void readSource({ url: entered }, clear); return; }
    void sendAsk({ kind: "wish", wish: entered }, [], clearSelection).then((ok) => { if (ok) clear(); });
  }

  return (
    <Sheet title={`${logMode ? "Log" : "Plan"} ${label} · ${formatTime(slot.time)}`} onClose={onClose}
      header={<PlanSheetHeader mode={mode} label={label} slot={slot.slot} time={slot.time} clock={formatTime(slot.time)} target={target} />}
      inset={{ label: logMode ? "Log what you ate" : `Plan with ${ASSISTANT_NAME}` }}
      subtitle={logMode ? "What you ate takes the planned meal’s place." : roomLeftLine(target)}>
      <div className="flex min-w-0 flex-col gap-3">
        {!logMode && <div role="group" aria-label="Quick picks"
          className="-mx-4 -mb-5 -mt-1 flex min-w-0 snap-x snap-mandatory scroll-px-4 gap-2 overflow-x-auto overscroll-x-contain px-4 pb-5 pt-1">
          {picks.map((pick) => <Button key={pick} size="sm" disabled={busy} className="snap-start"
            variant={active === pick ? "primary" : "secondary"} aria-pressed={active === pick} onClick={() => choose(pick)}>{pick}</Button>)}
        </div>}
        <PlanComposer draft={draft} onDraft={setDraft} onSubmit={submit} busy={busy}
          onPhoto={(file) => { void readSource(logMode ? { file, as: "plate" } : { file }); }}
          onDocument={(file) => { void readSource({ document: file }); }} photoNotice={<PhotoPrivacyNotice />}
          {...(logMode ? { label: "What you had", placeholder: "I had…", cameraFirst: "Snap what you ate",
            hint: "Snap your plate, tap + for a meal plan, or tell me what you had." }
            : { hint: "Ask for anything, paste a recipe link, or tap + for a photo or a meal plan." })} />
        {(loading || reading) && <Thinking label={reading ?? "Finding meal ideas…"} />}
        {placer.savePending && <Notice tone="info" title="Still saving this meal…" />}
        {photo.review && <PanelReview key={photo.review.draft.draftId} pending={photo.review} label={label}
          onConfirm={async (edits) => { const h = account(); return h ? photo.confirm(h, edits) : null; }}
          onCancel={photo.cancelReview} onDone={(filed) => { onLogged?.(filed); onClose(); }} />}
        {photo.shown && !reading && !reviewing && <PhotoResult result={photo.shown} label={label} targetKcal={target?.kcal}
          busy={busy} logging={photo.logging} onLogPlate={(factor) => logOnce((h) => photo.reviewPlate(h, factor))}
          onPick={(pick) => logOnce((h) => photo.reviewPick(h, pick))} />}
        {doc && !reading && (doc.kind === "other" ? <DocumentOther provenance={doc.provenance} /> : <DocumentPlan result={doc} label={label}
          busy={busy} placing={placer.placing} onUse={() => { if (doc.match) {
            placingMeal.current = null;
            void placer.place(slotAction(documentMeal(doc.match, slot.slot, target)), doc.match.title, doc.match.rules ?? null);
          } }} />)}
        {found && !reading && <p className="m-0 text-caption text-graphite">
          {found.title ? `From “${found.title}”` : "From your photo"}
          {found.ingredients.length > 0 && `: ${found.ingredients.slice(0, 6).join(", ")}`}
          <AiLabel provenance={found.provenance} className="ml-1.5 align-middle" />
        </p>}
        {photo.photo && !reading && !reviewing && (photo.shown || found) && <SwitchLine busy={busy}
          current={readOf((photo.shown ?? found)!.kind)} onSwitch={(read) => { void readSource({ as: read }); }} />}
        {error && <Notice tone={error === USED_BEFORE ? "info" : "error"} title={error}
          action={retryAvailable ? { label: "Try again", disabled: loading, onClick: () => { retryRef.current?.(); } } : undefined} />}
        {reply && !loading && !aside && <div className="flex min-w-0 flex-col gap-1.5">
          {tone ? <Notice tone={tone} title={reply}>{empty && ideas?.offer !== "add_items" ? EMPTY_BODY : undefined}</Notice>
            : <p className="m-0 text-body-md text-charcoal">{reply}</p>}
          {ideas?.offer === "add_items" && recipeAccess.enabled && (
            <Link href="/shop" className="self-start text-caption font-medium text-charcoal underline">Add to pantry</Link>
          )}
          <AiLabel provenance={replyProvenance} className="self-start" />
        </div>}
        {empty && !tone && <Notice tone="neutral" title={EMPTY_TITLE}>{EMPTY_BODY}</Notice>}
        {!loading && choices.map((meal, index) => <IdeaCard key={`${meal.wish}-${index}`} meal={meal} provenance={replyProvenance}
          label={label} busy={busy} placing={placer.placing && placingWish === meal.wish} onPlace={() => place(meal)} onSkip={() => skip(meal)} />)}
        {recipesOn && recipes && recipes.list.length > 0 && <section aria-label="Full recipes" className="flex min-w-0 flex-col gap-2">
          <h3 className="m-0 text-caption font-medium text-graphite">Full recipes that fit</h3>
          <CatalogRecipeResults blockId={`plan:${slot.slot}:${recipes.query}`} sourceEpoch={openingAccount?.epoch}
            recipes={recipes.list} stale={recipesStale} initialDate={date} initialSlotId={slot.slot} nested
            onPlanned={() => { onPlaced(); onClose(); }} />
        </section>}
      </div>
    </Sheet>
  );
}
