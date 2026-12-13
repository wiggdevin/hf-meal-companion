"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Sheet from "@/components/Sheet";
import Button from "@/components/ui/Button";
import Notice from "@/components/ui/Notice";
import Tag from "@/components/ui/Tag";
import ReasonChips from "@/components/meals/ReasonChips";
import { CONFIRM_MS, useButtonStatus } from "@/components/ui/useButtonStatus";
import { ingredientLine, portionLine, suggestionPhoto } from "@/components/recipes-hub/SuggestionCard";
import SuggestionCarousel from "@/components/recipes-hub/SuggestionCarousel";
import type { ButtonStatus } from "@/components/ui/Button";
import { AccountChanged, assertCurrent, currentAccountOrNull } from "@/lib/device/account";
import { loadEligibleLocalFoodIds } from "@/lib/foods/eligible-client";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { openWorldOf, UNJUDGED_DIET_FLAGS } from "@/lib/foods/rule-marks";
import { foodSignal, sendFoodSignals } from "@/lib/foods/signals-client";
import { favoriteMealSlots } from "@/lib/favorite-meals-client";
import { listRecipes } from "@/lib/recipes-client";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { allRows } from "@/lib/sync/idb";
import { occasionAt } from "@/lib/meals/occasion";
import type { AdmittedSwapRecipe, CatalogRead } from "@/lib/meals/swap-catalog-client";
import { recentSwapAlternatives, swapAlternatives, type SavedMealRow, type SwapAlternative }
  from "@/lib/today/swap-alternatives";
import { recentMeals } from "@/lib/log/recent-meals";
import { loadStore } from "@/lib/store";
import { swapSignalEvents } from "@/components/signals/swap-sheet-signals";
import type { Food } from "@/lib/foods";
import type { Macros, ResolvedSlot } from "@/lib/types";

type SwapCatalogMod = typeof import("@/lib/meals/swap-catalog-client");
const MEAL_SLOT = /^meal-[1-6]$/;
const FAILED = "Couldn’t change this meal. Try again.";

/** Two arrows passing: the Swap flow's mark. */
function SwapGlyph() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 4 3 8l4 4" /><path d="M3 8h13a4 4 0 0 1 4 4" /><path d="m17 20 4-4-4-4" /><path d="M21 16H8a4 4 0 0 1-4-4" />
  </svg>;
}

/** An open swap card: each of the meal's items with its own calories, then "Swap to this". */
function SwapDetail({ listLabel, rows, note, saving, status, onSwap }: {
  listLabel: string;
  note?: string;
  rows: { key: string | number; label: string; kcal: number }[];
  saving: boolean; status: ButtonStatus; onSwap: () => void;
}) {
  return <div className="flex min-w-0 flex-col gap-3 pb-1">
    <ul aria-label={listLabel} className="m-0 flex list-none flex-col p-0">
      {rows.map((item) => <li key={item.key}
        className="flex min-h-11 items-center gap-3 border-b border-hairline last:border-transparent">
        <span className="min-w-0 flex-1 break-words py-1 text-caption text-charcoal">{item.label}</span>
        <span className="shrink-0 text-tiny tabular-nums text-muted">{item.kcal} kcal</span>
      </li>)}
    </ul>
    {note && <p className="m-0 text-tiny text-muted">{note}</p>}
    <Button variant="primary" size="lg" block disabled={saving && status === "idle"} status={status}
      aria-disabled={saving || undefined} confirmLabel="Swapped" errorLabel="Try again"
      onClick={() => { if (!saving) onSwap(); }}>Swap to this</Button>
  </div>;
}

/**
 * Other meals for this slot, sized like it (lib/today/swap-alternatives.ts and, when recipe access
 * is enabled, eligible catalog recipes loaded on demand from lib/meals/swap-catalog-client.ts), as
 * a carousel of image cards inside the meal card. A tap grows a card in place to show the meal's
 * foods; its "Swap to this" re-checks the account's food rules at the write and confirms in the
 * button ("Swapped") before the flow folds back into the card. Every number on a card is that
 * meal's own.
 */
export default function MealSwapSheet({ slot, date, target, foods, currentOverride,
  onSelect, onReset, onEdit, onClose }: {
  slot: ResolvedSlot;
  /** The viewed date: with the slot's time it sets the meal occasion the plates are ranked for. */
  date?: string;
  target: Macros | undefined; foods: Record<string, Food>;
  currentOverride: boolean;
  onSelect: (option: SwapAlternative) => Promise<void>;
  onReset: () => Promise<void>; onEdit: () => void; onClose: () => void;
}) {
  const [account] = useState(currentAccountOrNull);
  const recipeAccess = useRecipeAccess();
  const [catalogMod, setCatalogMod] = useState<SwapCatalogMod | null>(null);
  const [options, setOptions] = useState<SwapAlternative[]>([]);
  /** W123: meals logged before, sized to this slot (`logged:<entryId>`). */
  const [recent, setRecent] = useState<SwapAlternative[]>([]);
  const [loading, setLoading] = useState(!!account && !!target && !slot.eaten);
  const [openWorld, setOpenWorld] = useState(false);
  const [rulesExcludedCount, setRulesExcludedCount] = useState(0);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The opening load failed outright (not a swap's own error): its notice offers Try again. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<CatalogRead | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const { reader: recipeReader, stale: recipesStale } = useRecipeReader<CatalogRead>({
    apply: (value) => { setCatalog(value); setCatalogError(null); },
    judged: (value) => Boolean(catalogMod?.isCatalogJudgedNow(value)),
  });
  const recipesOn = recipeAccess.enabled && MEAL_SLOT.test(slot.slot);
  const retryCatalog = () => {
    setCatalog(null); setCatalogError(null); setCatalogAttempt((n) => n + 1);
  };
  const retryLoad = () => {
    setError(null); setLoadFailed(false); setLoading(true);
    setCatalog(null); setCatalogError(null); setAttempt((n) => n + 1);
  };
  const swap = useButtonStatus();
  /** The user closed the flow while a save ran: the save still lands, the flow does not reclose. */
  const dismissed = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);
  const dismiss = () => { dismissed.current = true; onClose(); };
  /** A swap has saved: from that moment until the flow closes every action is locked, so a second tap
   *  on the confirming button, or "Back to the suggested meal", cannot write again (Sol review S1). */
  const [swapped, setSwapped] = useState(false);
  const saving = swap.status === "pending" || resetting || swapped;
  /** One id per opening of this sheet: the swap sheet's `swapped_away` and `picked` signals
   *  (Phase 18 W6) share it. */
  const slateId = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    if (!account || !target || slot.eaten || catalogMod) return;
    let live = true;
    void import("@/lib/meals/swap-catalog-client")
      .then((mod) => { if (live) setCatalogMod(mod); })
      .catch(() => { if (live) setCatalogError("Couldn’t load more meal options right now. Try again."); });
    return () => { live = false; };
  }, [account, target, slot.eaten, catalogMod, attempt, catalogAttempt]);

  useEffect(() => {
    let live = true;
    if (!account || !target || slot.eaten) return;
    void loadEligibleLocalFoodIds(account, foods).then(async (allowed) => {
      assertCurrent(account);
      if (!live) return;
      // Nothing was checked: say that and offer Try again, not that the rules left nothing.
      if ("rulesKey" in allowed && allowed.rulesKey === UNJUDGED_DIET_FLAGS) throw new Error();
      const isOpen = openWorldOf(allowed) !== undefined;
      setOpenWorld(isOpen);
      setRulesExcludedCount("marks" in allowed && allowed.marks instanceof Map ? allowed.marks.size : 0);
      const safeFoods = Object.fromEntries(Object.entries(foods).filter(([id]) => allowed.has(id)));
      // Open-world livePool needs local Avoid marks to exclude avoided families at once.
      const swapFoods = isOpen
        ? Object.fromEntries(Object.entries(foods).filter(([id, food]) => allowed.has(id) || food.status === "avoid"))
        : safeFoods;
      setOptions(swapAlternatives({ slot: slot.slot, target, foods: swapFoods,
        currentMealId: slot.meal?.id, currentComponents: slot.components,
        clock: slot.time, date, eligible: allowed }));
      let recipes: Awaited<ReturnType<typeof listRecipes>> = [];
      let rows: SavedMealRow[] = [];
      let savedSlots: Awaited<ReturnType<typeof favoriteMealSlots>> = {};
      try {
        [recipes, rows, savedSlots] = await Promise.all([listRecipes(), allRows(account, "favorites_meals"),
          favoriteMealSlots(account)]) as [typeof recipes, SavedMealRow[], typeof savedSlots];
      } catch (caught) {
        if (caught instanceof AccountChanged) throw caught;
        if (live) setError("Saved meals aren’t available right now. Your foods are still here.");
      }
      assertCurrent(account);
      if (!live) return;
      const refs = readPrefRefCache(account.userId);
      setRecent(recentSwapAlternatives({ target, foods: safeFoods, refs,
        recent: recentMeals(loadStore().days, { limit: 20 }).map(({ entry }) =>
          ({ id: entry.id, name: entry.name, items: entry.items ?? [] })),
        currentComponents: slot.components }));
      setOptions(swapAlternatives({ slot: slot.slot, target, foods: swapFoods,
        refs, recipes, savedSlots,
        savedMeals: rows, currentMealId: slot.meal?.id, currentComponents: slot.components,
        clock: slot.time, date, eligible: allowed }));
    }).catch((caught: unknown) => {
      if (!live) return;
      if (caught instanceof AccountChanged) { onClose(); return; }
      setOptions([]); setRecent([]); setCatalog(null); setLoadFailed(true);
      setError(caught instanceof Error && caught.message ? caught.message : "Couldn’t check your food rules.");
    }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // This flow is keyed by slot and date on Today; its opening snapshot is fixed, and only a retry
    // after a failed load reads it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  useEffect(() => {
    if (!account || !target || slot.eaten || !recipesOn || loadFailed || !catalogMod) {
      recipeReader.clear();
      return;
    }
    let live = true;
    void recipeReader.read(async (signal) => {
      const read = await catalogMod.fetchSwapCatalog(slot.slot, slot.time, signal);
      return read ?? { recipes: [], judgedKey: "", limitations: [] };
    }).then((outcome) => {
      if (!live || outcome.status === "superseded") return;
      if (outcome.status === "failed") {
        if (outcome.error instanceof AccountChanged) { onClose(); return; }
        setCatalog(null);
        setCatalogError(outcome.error instanceof Error && outcome.error.message
          ? outcome.error.message : "Couldn’t load recipes right now. Try again.");
      }
    });
    return () => { live = false; recipeReader.clear(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipesOn, loadFailed, attempt, catalogAttempt, catalogMod]);

  /** The write behind a choice, checked against the account and its current food rules first. */
  async function write(option: SwapAlternative) {
    if (slot.eaten) throw new Error("This meal is already marked eaten.");
    if (!account) throw new AccountChanged();
    assertCurrent(account);
    const allowed = await loadEligibleLocalFoodIds(account, foods);
    if (!option.foodIds.every((id) => allowed.has(id))) {
      throw new Error("Your food rules changed. Reopen swaps to see safe choices.");
    }
    await onSelect(option);
    assertCurrent(account);
  }

  function sendSwapSignals(option: SwapAlternative, tappedAt: Date) {
    if (option.id.startsWith("logged:")) return;
    const events = swapSignalEvents({ slateId: slateId.current, currentComponents: slot.components,
      shownOptions: options, chosenOption: option, foods,
      occasion: occasionAt(slot.time, { slot: slot.slot }) });
    if (events.length) {
      void sendFoodSignals(events.map((event) => foodSignal(event, tappedAt))).catch(() => {});
    }
  }

  async function swapTo(option: SwapAlternative) {
    if (saving || slot.eaten) return;
    const tappedAt = new Date();
    setError(null);
    const outcome = await swap.run(() => write(option));
    if (outcome.ok) {
      setSwapped(true);
      sendSwapSignals(option, tappedAt);
      closeTimer.current = setTimeout(() => { if (!dismissed.current) onClose(); }, CONFIRM_MS);
      return;
    }
    if (outcome.error instanceof AccountChanged) { onClose(); return; }
    setError(outcome.error instanceof Error && outcome.error.message ? outcome.error.message : FAILED);
  }

  async function swapToRecipe(admitted: AdmittedSwapRecipe) {
    if (saving || slot.eaten || !catalogMod) return;
    setError(null);
    const outcome = await swap.run(async () => {
      if (!account) throw new AccountChanged();
      await catalogMod.commitSwapRecipe({ account, admitted, date, slot: slot.slot, stale: recipesStale });
    });
    if (outcome.ok) {
      setSwapped(true);
      closeTimer.current = setTimeout(() => { if (!dismissed.current) onClose(); }, CONFIRM_MS);
      return;
    }
    if (outcome.error instanceof AccountChanged) { onClose(); return; }
    setError(outcome.error instanceof Error && outcome.error.message ? outcome.error.message : FAILED);
  }

  async function backToSuggested() {
    if (saving || slot.eaten) return;
    try {
      if (!account) throw new AccountChanged();
      assertCurrent(account);
      setResetting(true);
      setError(null);
      await onReset();
      assertCurrent(account);
      if (!dismissed.current) onClose();
    } catch (caught) {
      if (caught instanceof AccountChanged) { onClose(); return; }
      setError(caught instanceof Error && caught.message ? caught.message : FAILED);
    } finally { setResetting(false); }
  }

  const catalogPending = Boolean(account && target && !slot.eaten && recipesOn && !loadFailed
    && catalog === null && catalogError === null);
  const catalogAdmission = catalog && catalogMod && account && target && recipesOn && !loadFailed && !slot.eaten
    ? catalogMod.admitSwapCatalog({ read: catalog, stale: recipesStale, foods,
      target, currentMealId: slot.meal?.id, currentMealName: slot.meal?.name })
    : null;
  const catalogRecipes = !loading && !loadFailed && catalogAdmission ? catalogAdmission.recipes : [];
  const noOptions = options.length === 0 && recent.length === 0 && catalogRecipes.length === 0;
  const catalogUnchecked = !loading && !loadFailed
    && Boolean(catalogAdmission?.rulesUnchecked && catalogAdmission.recipes.length === 0);
  /** Without recipe access the same load only brings the empty-state help, needed when nothing is offered. */
  const helperError = recipesOn || noOptions ? catalogError : null;
  const catalogNotice = !loadFailed && !slot.eaten
    ? (helperError ?? (catalogUnchecked
      ? (catalog?.limitations[0] ?? "Recipes couldn’t be checked against your current food rules. Try again.")
      : null))
    : null;
  const eatsCount = Object.values(foods).filter((food) => food.status === "eats").length;
  const waiting = loading || catalogPending || (recipesOn && recipesStale)
    || (recipeAccess.loading && noOptions && !loadFailed)
    || (noOptions && !loadFailed && !catalogNotice && !slot.eaten && !!account && !!target && !catalogMod);
  const accessError = Boolean(target && !slot.eaten && !loadFailed && !loading && !catalogNotice
    && noOptions && recipeAccess.unavailable);
  const guidance = target && !slot.eaten && noOptions && !waiting && !loadFailed && !catalogNotice
    && !accessError && catalogMod
    ? catalogMod.emptySwapGuidance({ eatsCount, isOpenWorld: openWorld, recipesOn, rulesExcludedCount,
      recipeExcludedCount: catalogAdmission?.excludedCount ?? 0, recipeLimitations: catalog?.limitations ?? [] })
    : null;

  const altRows = (option: SwapAlternative) => option.components.map((item, index) => ({
    key: `${item.name}-${index}`, label: item.name, kcal: Math.round(item.macros.kcal),
  }));

  const catalogCards = catalogMod ? catalogRecipes.map((admitted) => {
    const view = catalogMod.recipeCardView(admitted);
    return {
      id: view.id, name: view.name, image: view.image,
      description: ingredientLine(admitted.recipe.ingredients), values: view.macros,
      tag: <Tag size="md" tone="olive">Recipe</Tag>,
      detail: <SwapDetail listLabel={`${view.name} ingredients`} rows={view.rows} saving={saving}
        note={view.estimated ? "Sized to this meal’s target from estimated nutrition." : undefined}
        status={swap.status} onSwap={() => { void swapToRecipe(admitted); }} />,
    };
  }) : [];

  return <Sheet title={`Swap ${slot.label}`} inset={{ label: "Swap", glyph: <SwapGlyph /> }}
    subtitle={recipesOn
      ? "Other meals sized to this slot’s plan, from your foods, saved meals and recipes."
      : "Other meals sized to this slot’s plan, from your foods and saved meals."}
    onClose={dismiss}>
    <div className="flex min-w-0 flex-col gap-3">
      {slot.eaten && <Notice tone="neutral" title="This meal is already marked eaten.">
        Mark it not eaten on Today before swapping it.
      </Notice>}
      {!slot.eaten && waiting && <p role="status" className="m-0 text-caption text-graphite">
        Checking your food rules and meal options…
      </p>}
      {error && <Notice tone="error" title={error}
        action={loadFailed ? { label: "Try again", onClick: retryLoad } : undefined} />}
      {catalogNotice && <Notice tone="error" title={catalogNotice}
        action={{ label: "Try again", onClick: retryCatalog }} />}
      {accessError && <Notice tone="error" title="Couldn’t check recipe access right now."
        action={{ label: "Try again", onClick: () => { recipeAccess.retry(); retryLoad(); } }} />}
      {guidance && <Notice tone="neutral" title={guidance.title}>
        {guidance.body}{" "}
        <Link href={guidance.nextStep.href} className="tap font-medium text-charcoal underline">
          {guidance.nextStep.label}
        </Link>
      </Notice>}
      {!slot.eaten && !target && <Notice tone="neutral"
        title="Meals to swap in are sized to this meal's target, and it has none right now. You can still edit this meal." />}
      {!slot.eaten && options.length > 0 && <SuggestionCarousel label="Meals to swap in" nested
        items={options.map((option) => ({ id: option.id, name: option.name,
          image: suggestionPhoto(option.name, option.components),
          description: portionLine(option.components), values: option.macros,
          tag: <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
            <Tag size="md" tone={option.source === "Your foods" ? "neutral" : "olive"}>{option.source}</Tag>
            <ReasonChips reasons={option.reasons} size="md" />
          </span>,
          detail: <SwapDetail listLabel={`${option.name} foods`} rows={altRows(option)} saving={saving}
            status={swap.status} onSwap={() => { void swapTo(option); }} /> }))} />}
      {!slot.eaten && catalogCards.length > 0 && options.length > 0
        && <p className="m-0 text-overline text-graphite">Full recipes</p>}
      {!slot.eaten && catalogCards.length > 0 && <SuggestionCarousel
        label={options.length > 0 ? "Full recipes to swap in" : "Meals to swap in"} nested
        items={catalogCards} />}
      {!slot.eaten && recent.length > 0 && <p className="m-0 text-overline text-graphite">Recent meals</p>}
      {!slot.eaten && recent.length > 0 && <SuggestionCarousel label="Recent meals" nested
        items={recent.map((option) => ({ id: option.id, name: option.name,
          image: suggestionPhoto(option.name, option.components),
          description: portionLine(option.components), values: option.macros,
          tag: <Tag size="md" tone="olive">{option.source}</Tag>,
          detail: <SwapDetail listLabel={`${option.name} foods`} rows={altRows(option)} saving={saving}
            status={swap.status} onSwap={() => { void swapTo(option); }} /> }))} />}
      {!slot.eaten && <div className="flex min-w-0 flex-wrap justify-center gap-x-2">
        <Button variant="ghost" disabled={saving} onClick={onEdit}>Edit this meal</Button>
        {currentOverride && <Button variant="ghost" disabled={saving}
          status={resetting ? "pending" : undefined} onClick={() => { void backToSuggested(); }}>
          Back to the suggested meal
        </Button>}
      </div>}
    </div>
  </Sheet>;
}
