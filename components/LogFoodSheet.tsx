"use client";

import { flagWords } from "@/lib/policy/reason-words";
import { X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import CaptureRow, { closeThenCapture } from "@/components/CaptureRow";
import CatalogSearch from "@/components/CatalogSearch";
import FavoritesStrip from "@/components/FavoritesStrip";
import FoodDetailSheet from "@/components/FoodDetailSheet";
import LogFoodPortion from "@/components/LogFoodSheet.Portion";
import { localOnlyMessage, pickForCard, sheetCard } from "@/components/LogFoodSheet.picks";
import { BADGE_MINE_CLASS, BADGE_MINE_STYLE, BADGE_USDA_CLASS, BADGE_USDA_STYLE, ROW_CLASS, ROW_META_CLASS, ROW_STYLE,
  ROW_TITLE_CLASS, SECTION_LABEL_CLASS } from "@/components/LogFoodSheet.styles";
import { MacroFigure, MacroLine } from "@/components/nutrition/MacroText";
import ProjectedDayTotals, { type DayProjection } from "@/components/ProjectedDayTotals";
import Sheet, { Pill } from "@/components/Sheet";
import { useSheetRelog } from "@/components/today/useSheetRelog";
import type { RelogStart } from "@/components/today/useRelogBatches";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import Button from "@/components/ui/Button";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import WorkingLine from "@/components/WorkingLine";
import { captureActions } from "@/lib/capture-client";
import type { CaptureMethod } from "@/lib/capture/flags";
import { catalogSearchEnabled, getFoodDetail, openedVerdict, toCachedRevision, type CatalogRow } from "@/lib/catalog-client";
import { scanRulesStamp } from "@/lib/barcode/client";
import { portionPill, rowServingLine } from "@/lib/catalog/serving";
import type { CachedPortion, CachedRevision } from "@/lib/db/catalog-cache";
import { AccountChanged, currentAccountOrNull } from "@/lib/device/account";
import type { FavoriteRow } from "@/lib/favorites";
import { dbFood, logPortionsFor, mineAsDb, searchFoods, type DbFood, type DbPortion } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { resolveFoodRef, type FoodRefFailureReason } from "@/lib/log-client";
import { commitLogEntry, committedEntry, outcomeFor } from "@/lib/log-commit-client";
import { catalogCard, fmt } from "@/lib/log/catalog-card";
import { gramsForPortion, parseGramsText, roundGrams } from "@/lib/log/grams";
import { mealCard, sumMacros } from "@/lib/log/meal-card";
import { localOnlyCard, preparePickedCommit, type LogPick } from "@/lib/log/picked-commit";
import { deferPickedCommit } from "@/lib/log/picked-deferred";
import { relogDetail, sameAsYesterdayCopy, sameAsYesterdayKey, yesterdayInSlot } from "@/lib/log/quick-relog";
import { recentMeals } from "@/lib/log/recent-meals";
import { NUTRITION_UNCHECKED_COPY, PARTIAL_NOTE, commitNutritionUnchecked } from "@/lib/nutrition-display";
import type { FoodDetail } from "@/lib/server/catalog";
import { localIsoDate } from "@/lib/settings/date";
import { beginRun } from "@/lib/timing";
import type { LoggedFood, Macros, SlotId, StoredDay } from "@/lib/types";

const WRAP_CHIP = "h-auto max-w-full shrink-0 flex-col items-start whitespace-normal py-1.5 text-left";
const NOT_VERIFIED = "Not verified — check the pack";
const LOG_ERROR = "That did not log. Try again.";

export const canConfirmPortion = (grams: number, foodRefId: string | null, submitting: boolean): boolean =>
  grams > 0 && foodRefId !== null && !submitting;
export const canSaveMeal = (itemCount: number, submitting: boolean): boolean =>
  itemCount > 0 && !submitting;

type View = "search" | "portion" | "meal";
type CatalogRef =
  | { status: "pending" }
  | { status: "ready"; foodRefId: string }
  | { status: "error"; reason: FoodRefFailureReason | null };
type PickerState =
  | { kind: "idle"; blocked?: string | null; favoriteNote?: string | null }
  | { kind: "loading" }
  | { kind: "bundled"; food: DbFood; portion: DbPortion; qty: number; unverified?: boolean }
  | {
      kind: "catalog"; revision: CachedRevision; offPlan: string[]; unverified?: boolean; portion: CachedPortion | null;
      qty: number; grams: number; gramsText: string; typedPer: number | null;
      detail: FoodDetail | null; detailsOpen: boolean; ref: CatalogRef;
    };

const offPlanLine = (flags: string[]) =>
  `Off-plan: ${flagWords(flags)}. Logging it is still the right call.`;
const newId = (tag: string) =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}-${tag}`;
const stepQty = (q: number) => Math.max(0.25, Math.round(q * 4) / 4);
const usablePortions = (rev: CachedRevision): CachedRevision => {
  const portions = rev.portions.filter((p) => Number.isFinite(p.gramWeight) && p.gramWeight > 0);
  return portions.length === rev.portions.length ? rev : { ...rev, portions };
};
const catalogHint = (ref: CatalogRef) => ref.status === "pending" ? "Getting this food ready…"
  : ref.status === "error" && ref.reason === "rpc_error" ? "Could not save that pick. Try again."
    : ref.status === "error" && ref.reason === "signed_out" ? "Sign in to log from the catalog." : null;

function RecentMealsRow({ days, slot, at, busy, onRelog }: {
  days: Record<string, StoredDay>; slot: SlotId; at?: Date; busy: boolean;
  onRelog: (entries: LoggedFood[], durableKey?: string) => void;
}) {
  const id = useId(), day = localIsoDate(at ?? new Date()), today = localIsoDate(new Date());
  const { recents, yesterday } = useMemo(() => ({
    recents: recentMeals(days, { limit: 6 }),
    yesterday: day <= today ? yesterdayInSlot(days, day, slot) : { copy: [], omitted: [] },
  }), [days, day, slot, today]);
  if (!recents.length && !yesterday.copy.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`} id={`${id}-label`}>Log again</span>
      <div role="group" aria-labelledby={`${id}-label`} className="flex gap-2 overflow-x-auto pb-1">
        {yesterday.copy.length > 0 && (
          <Button variant="tertiary" size="sm" className={WRAP_CHIP} disabled={busy}
            aria-describedby={`${id}-copy`} onClick={() => onRelog(yesterday.copy, sameAsYesterdayKey(day, slot))}>
            Same as yesterday
          </Button>
        )}
        {recents.map((meal) => (
          <Button key={meal.entry.id} variant="tertiary" size="sm" className={WRAP_CHIP} disabled={busy}
            aria-label={`Log ${meal.entry.name} again, ${relogDetail(meal, day)}`}
            onClick={() => onRelog([meal.entry])}>
            <span>{meal.entry.name}</span>
            <span className="text-caption text-text-hint">{relogDetail(meal, day)}</span>
          </Button>
        ))}
      </div>
      {yesterday.copy.length > 0 && (
        <p id={`${id}-copy`} className="m-0 pl-1.5 text-caption text-text-hint">
          {`Same as yesterday: ${sameAsYesterdayCopy(yesterday)}`}
        </p>
      )}
    </div>
  );
}

export default function LogFoodSheet({
  mode, mine, slot, projection, onAdd, onSomethingElse, onClose, onCapture, onScan,
  at, days, onRelog, relogPending = false,
}: {
  mode: "food" | "meal"; mine: Record<string, Food>; slot: SlotId; projection?: DayProjection;
  onAdd: (entry: LoggedFood, date?: string, notice?: string, saved?: string) => void;
  at?: Date; onSomethingElse: () => void; onClose: () => void;
  onCapture: (method: CaptureMethod) => void; onScan?: () => void;
  days?: Record<string, StoredDay>; onRelog?: RelogStart; relogPending?: boolean;
}) {
  const router = useRouter();
  const [view, setView] = useState<View>(mode === "meal" ? "meal" : "search");
  const [query, setQuery] = useState("");
  const [picker, setPicker] = useState<PickerState>({ kind: "idle" });
  const [mealName, setMealName] = useState("");
  const [mealNote, setMealNote] = useState("");
  const [mealPicks, setMealPicks] = useState<LogPick[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false), addedToMeal = useRef(false), pickSeq = useRef(0);
  useEffect(() => { addedToMeal.current = false; }, [view]);

  const items = mealPicks.map((p) => p.card);
  const [uncheckedIds, setUncheckedIds] = useState<string[]>([]);
  const mealSoFar = mode === "meal" ? sumMacros(items) : null;
  const withMeal = (m: Macros): Macros => mealSoFar
    ? { kcal: m.kcal + mealSoFar.kcal, protein: m.protein + mealSoFar.protein, carbs: m.carbs + mealSoFar.carbs, fat: m.fat + mealSoFar.fat }
    : m;
  const commitFeedback = useActionFeedback();
  const commitNotice = <ActionFeedbackToast notice={commitFeedback.notice} onDismiss={commitFeedback.dismiss} />;
  const relogs = useSheetRelog({
    onRelog: mode === "food" ? onRelog : undefined, onClose, notify: commitFeedback.notify,
    inFlightRef: inFlight, setSubmitting, at, slot, days: days ?? {},
  });
  const committed = (send: () => ReturnType<typeof commitLogEntry>) => commitFeedback.run(async () => {
    const result = await send();
    const outcome = outcomeFor(result);
    if (!outcome.keep) throw new Error(outcome.message ?? LOG_ERROR);
    return result;
  }, { kind: "commit", failureMessage: (cause) => (cause instanceof Error ? cause.message : LOG_ERROR) });

  const patchCatalog = (
    fn: (cur: Extract<PickerState, { kind: "catalog" }>) => Extract<PickerState, { kind: "catalog" }>,
  ) => setPicker((c) => (c.kind === "catalog" ? fn(c) : c));
  const useCatalog = catalogSearchEnabled();
  const hits = useMemo(() => searchFoods(query, mine), [query, mine]);
  const blocked = picker.kind === "idle" ? picker.blocked ?? null : null;
  const favoriteNote = picker.kind === "idle" ? picker.favoriteNote ?? null : null;

  const backToSearch = () => { pickSeq.current += 1; setPicker({ kind: "idle" }); setView("search"); };
  function pick(id: string, source: "db" | "mine", unverified?: boolean) {
    const food = source === "mine" ? mineAsDb(mine[id]) : dbFood(id);
    if (!food) return;
    setPicker({ kind: "bundled", food, portion: logPortionsFor(food)[0], qty: 1, unverified });
    setView("portion");
  }

  /** `saved` is the reference the scan stored on this phone, for when the server cannot be asked. */
  async function attachFoodRef(catalogFoodId: number, seq: number, saved?: string) {
    let ref: string | null = null, reason: FoodRefFailureReason | null = null;
    try { ref = await resolveFoodRef(catalogFoodId, (r) => { reason = r; }) ?? ((reason as FoodRefFailureReason | null) === "rpc_error" ? saved ?? null : null); }
    catch { ref = null; reason = "rpc_error"; }
    if (seq !== pickSeq.current) return;
    setPicker((cur) => cur.kind === "catalog" && cur.revision.catalog_food_id === catalogFoodId
      ? { ...cur, ref: ref !== null ? { status: "ready", foodRefId: ref } : { status: "error", reason } }
      : cur);
  }

  async function pickCatalogRow(row: CatalogRow, judged = true) {
    const seq = ++pickSeq.current;
    setPicker({ kind: "loading" });
    if (row.offline || row.catalogFoodId === null) {
      if (!row.offlineFoodId) {
        setPicker({ kind: "idle", blocked: "That result cannot be opened. Try another." });
        return;
      }
      pick(row.offlineFoodId, row.offlineSource ?? "db", row.unverified);
      return;
    }
    const stamp = scanRulesStamp();
    const result = await getFoodDetail(row.catalogFoodId, { revisionId: row.revisionId ?? undefined });
    if (seq !== pickSeq.current) return;
    if (result.kind !== "ok" && result.kind !== "cached") {
      setPicker({
        kind: "idle",
        blocked: result.kind === "not_found" ? "That food is no longer in the catalog."
          : "No signal, and this food is not saved on the phone yet. Pick another, or log it when you are back online.",
      });
      return;
    }
    const revision = usablePortions(result.kind === "ok" ? toCachedRevision(result.detail) : result.revision);
    const preferred = revision.portions.find((p) => p.isDefault) ?? revision.portions[0] ?? null;
    const startGrams = preferred ? gramsForPortion({ gramWeight: preferred.gramWeight }, 1) : 100;
    setPicker({
      kind: "catalog", revision, ...openedVerdict(row, result, stamp, judged), portion: preferred, qty: 1, grams: startGrams,
      gramsText: String(startGrams), typedPer: preferred ? null : 100,
      detail: result.kind === "ok" ? result.detail : null, detailsOpen: false, ref: { status: "pending" },
    });
    setView("portion");
    await attachFoodRef(revision.catalog_food_id, seq, revision.food_ref_id);
  }

  async function handleFavoritePick(fav: FavoriteRow) {
    if (relogs.canRelog(fav) && await relogs.relogFavorite(fav)) return;
    if (fav.kind === "recipe") { router.push("/foods#recipes"); return; }
    if (fav.kind === "meal" || fav.catalogFoodId == null) {
      setPicker({
        kind: "idle",
        favoriteNote: fav.kind === "meal" ? "Saved meals are offered in each meal's swap list on Today."
          : `Search for ${fav.name} once on this phone, then the star logs it from here.`,
      });
      return;
    }
    void pickCatalogRow({
      key: `fav:${fav.id}`, catalogFoodId: fav.catalogFoodId, revisionId: fav.revisionId ?? null,
      description: fav.name, brand: null, sourceTile: "USDA", prefStatus: null,
      qualityFlags: [], offPlan: [], offline: false, score: 1,
    } as CatalogRow, false);
  }

  async function logPicks(picks: LogPick[], local: LoggedFood, meal?: { name: string; note: string }) {
    if (inFlight.current) return;
    inFlight.current = true; setSubmitting(true);
    try {
      const input = { picks, slot, meal, at: at ?? new Date(), account: currentAccountOrNull() };
      let prepared: Awaited<ReturnType<typeof preparePickedCommit | typeof deferPickedCommit>>;
      try {
        prepared = await preparePickedCommit(input);
        if (prepared.status !== "ready") prepared = await deferPickedCommit(input, prepared);
      }
      catch (e) {
        if (!(e instanceof AccountChanged)) commitFeedback.notify({ tone: "error", message: LOG_ERROR });
        return;
      }
      if (prepared.status === "deferred") { onAdd(prepared.entry, prepared.date); return; }
      if (prepared.status !== "ready") { onAdd(localOnlyCard(local), undefined, localOnlyMessage(prepared)); return; }
      const { req, entry, account } = prepared;
      const filed = req.local_date;
      const path = meal ? "meal-log" : "search-log";
      const outcome = await committed(() =>
        commitLogEntry(req, { optimistic: { date: filed, entry }, account, timingPath: path, run: beginRun(path) }));
      if (!outcome.ok) return;
      if (commitNutritionUnchecked(outcome.value)) onAdd(committedEntry(filed, entry), filed, undefined, NUTRITION_UNCHECKED_COPY);
      else onAdd(committedEntry(filed, entry), filed);
    } finally { inFlight.current = false; setSubmitting(false); }
  }

  async function commitPick(next: LogPick, entry: LoggedFood, unverified?: boolean) {
    if (mode === "meal") {
      if (addedToMeal.current) return;
      addedToMeal.current = true;
      if (unverified) setUncheckedIds((ids) => [...ids, next.card.id]);
      setMealPicks((list) => [...list, next]); setQuery(""); setView("meal");
      return;
    }
    await logPicks([next], entry);
  }

  async function confirmCatalogPortion() {
    if (picker.kind !== "catalog" || picker.ref.status !== "ready" || submitting) return;
    const { revision, portion, qty, grams, offPlan, unverified, ref } = picker;
    const entryId = crypto.randomUUID(), itemId = crypto.randomUUID();
    const entry = catalogCard({
      revision, entryId, itemId, foodRefId: ref.foodRefId, grams, qty, portion, at: at ?? new Date(), flags: offPlan,
    });
    await commitPick({
      source: "catalog", card: entry, itemId, foodRefId: ref.foodRefId, revision, grams,
      qty: entry.qty, unit: portion ? "portion" : "g", portionId: portion?.id ?? null,
    }, entry, unverified);
  }

  async function confirmPortion() {
    if (picker.kind !== "bundled" || submitting) return;
    const entry = sheetCard(picker.food, picker.portion, picker.qty, { id: newId("f"), at: (at ?? new Date()).toISOString() }, mine);
    await commitPick(pickForCard(picker.food, entry, mine), entry, picker.unverified);
  }

  async function saveMeal() {
    if (!mealPicks.length || submitting) return;
    setPicker({ kind: "idle" });
    await logPicks(
      mealPicks,
      mealCard({ entryId: crypto.randomUUID(), at: at ?? new Date(), items, catalogItems: [], name: mealName, note: mealNote }),
      { name: mealName, note: mealNote },
    );
  }

  const captureRow = (
    <CaptureRow actions={captureActions()} onCapture={closeThenCapture(onClose, onCapture)}
      scan={onScan ? () => { onClose(); onScan(); } : undefined} />
  );

  if (view === "meal") {
    return (
      <Sheet title="Log a meal" onClose={onClose}
        subtitle="Name it, add what was in it, leave a note. You can come back to the note later."
        footer={
          <div className="flex flex-col gap-2.5">
            <div className="flex items-baseline justify-between px-1.5">
              <span className={ROW_META_CLASS}>Meal so far</span>
              <span className={`tabular-nums ${ROW_TITLE_CLASS}`}><MacroLine values={sumMacros(items)} /></span>
            </div>
            <Button variant="tertiary" block onClick={() => setView("search")}>Add a food to this meal</Button>
            <Button variant="primary" size="lg" block confirmLabel="Logged" {...commitFeedback.controlProps}
              disabled={!canSaveMeal(items.length, submitting)} onClick={saveMeal}>Log this meal</Button>
            <WorkingLine active={submitting} step="commit" />{commitNotice}
          </div>
        }>
        <div className="flex flex-col gap-4">
          {captureRow}
          {blocked && <Notice tone="error" title={blocked} className="mb-2" />}
          <label className="flex flex-col gap-1.5">
            <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`}>Meal name</span>
            <input value={mealName} onChange={(e) => setMealName(e.target.value)} aria-label="Meal name"
              placeholder="Meal name, e.g. Chipotle bowl"
              className="well h-12 w-full px-4 text-body font-medium text-charcoal placeholder:text-muted" />
          </label>
          <div className="flex flex-col gap-2.5">
            <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`}>In this meal</span>
            {!items.length ? <Notice tone="neutral" title="Nothing in it yet. Tap “Add a food to this meal”." /> : (
              <ul className="flex flex-col gap-2">
                {items.map((i) => (
                  <li key={i.id} className={`flex items-center gap-3 px-3.5 py-3 ${ROW_CLASS}`} style={ROW_STYLE}>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className={`truncate ${ROW_TITLE_CLASS}`}>{i.name}</span>
                      <span className={`tabular-nums ${ROW_META_CLASS}`}>
                        {fmt(i.qty)} × {i.portionLabel} · <MacroLine values={i.macros} />
                      </span>
                      {!!i.flags?.length && <span className={ROW_META_CLASS}>{offPlanLine(i.flags)}</span>}
                      {uncheckedIds.includes(i.id) && <span className={ROW_META_CLASS}>{NOT_VERIFIED}</span>}
                    </span>
                    <button type="button" onClick={() => setMealPicks((l) => l.filter((x) => x.card.id !== i.id))}
                      aria-label={`Remove ${i.name}`}
                      className="tap -mr-2 flex shrink-0 items-center justify-center text-graphite">
                      <X size={16} strokeWidth={1.75} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="flex flex-col gap-1.5">
              <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`}>Note</span>
              <textarea value={mealNote} onChange={(e) => setMealNote(e.target.value)} rows={3} aria-label="Note"
                placeholder="e.g. felt fine after"
                className="well w-full resize-none px-4 py-3 text-caption font-normal text-charcoal placeholder:text-muted" />
            </label>
          </div>
        </div>
      </Sheet>
    );
  }

  if (view === "portion" && picker.kind === "catalog") {
    if (picker.detail && picker.detailsOpen) {
      return <FoodDetailSheet detail={picker.detail}
        onClose={() => patchCatalog((c) => ({ ...c, detailsOpen: false }))} />;
    }
    const foodRefId = picker.ref.status === "ready" ? picker.ref.foodRefId : null;
    return (
      <LogFoodPortion revision={picker.revision}
        subtitle={[picker.offPlan.length && offPlanLine(picker.offPlan), picker.unverified && NOT_VERIFIED].filter(Boolean).join(" ") || undefined}
        portion={picker.portion} qty={picker.qty} grams={picker.grams} gramsText={picker.gramsText}
        mode={mode} projection={projection} mealSoFar={mealSoFar}
        canCommit={canConfirmPortion(picker.grams, foodRefId, submitting)} saving={submitting}
        hint={catalogHint(picker.ref)} notice={commitNotice} onBack={backToSearch} onClose={onClose}
        onConfirm={confirmCatalogPortion}
        onDetails={picker.detail ? () => patchCatalog((c) => ({ ...c, detailsOpen: true })) : undefined}
        onPortion={(p) => patchCatalog((c) => {
          const qty = c.qty || 1, grams = gramsForPortion({ gramWeight: p.gramWeight }, qty);
          return { ...c, portion: p, typedPer: null, qty, grams, gramsText: String(grams) };
        })}
        onQty={(nextQty) => patchCatalog((c) => {
          const qty = stepQty(nextQty);
          const grams = c.portion ? gramsForPortion({ gramWeight: c.portion.gramWeight }, qty)
            : c.typedPer !== null ? roundGrams(c.typedPer * qty) : c.grams;
          return { ...c, qty, grams, gramsText: c.portion || c.typedPer !== null ? String(grams) : c.gramsText };
        })}
        onGramsText={(gramsText) => patchCatalog((c) => {
          const n = parseGramsText(gramsText);
          return { ...c, gramsText, portion: null, grams: n ?? 0, typedPer: n !== null && c.qty > 0 ? n / c.qty : null };
        })} />
    );
  }

  if (view === "portion" && picker.kind === "bundled") {
    const shown = (p: DbPortion, q: number) => sheetCard(picker.food, p, q, { id: "shown", at: "" }, mine);
    const { grams, macros, massUnknown } = shown(picker.portion, picker.qty);
    const { sr, per100g } = picker.food;
    const stepBtn = (delta: number, label: string, glyph: string) => (
      <button type="button" aria-label={label}
        onClick={() => setPicker((c) => (c.kind === "bundled" ? { ...c, qty: stepQty(c.qty + delta) } : c))}
        className="tap flex h-11 w-11 items-center justify-center rounded-full text-subheading font-semibold text-graphite">
        {glyph}
      </button>
    );
    return (
      <Sheet title={picker.food.name} subtitle={picker.unverified ? NOT_VERIFIED : undefined} onClose={onClose}
        footer={
          <div className="flex flex-col gap-2.5">
            <Button variant="primary" size="lg" block disabled={submitting} onClick={confirmPortion}>
              {mode === "meal" ? "Add to meal" : "Add"} · <MacroFigure macro="kcal" value={macros.kcal} />
            </Button>
            <WorkingLine active={submitting} step="commit" />{commitNotice}
            <Button variant="tertiary" block onClick={backToSearch}>Back to search</Button>
          </div>
        }>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2.5">
            <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`}>Serving</span>
            <div className="flex flex-wrap gap-2">
              {logPortionsFor(picker.food).map((p) => (
                <Pill key={p.label} active={p.label === picker.portion.label}
                  onClick={() => setPicker((c) => (c.kind === "bundled" ? { ...c, portion: p } : c))}>
                  {portionPill({ label: p.label, grams: p.grams, kcal: shown(p, 1).macros.kcal })}
                </Pill>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2.5">
            <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`}>How many</span>
            <div className="flex items-center gap-3">
              <div className="pill inline-flex"><div className="pill-in flex items-center">
                {stepBtn(-0.25, "Less", "−")}
                <span className="min-w-11 text-center text-caption font-normal text-charcoal tabular-nums">
                  {fmt(picker.qty)}
                </span>
                {stepBtn(0.25, "More", "+")}
              </div></div>
              {(massUnknown || grams > 0) && (
                <span className={`tabular-nums ${ROW_META_CLASS}`}>
                  {massUnknown ? `= ${fmt(picker.qty)} × ${picker.portion.label}` : `= ${fmt(grams)} g`}
                </span>
              )}
            </div>
          </div>
          <section className={`flex flex-col gap-1 px-3.5 py-3.5 ${ROW_CLASS}`} style={ROW_STYLE}>
            <span className="text-title tabular-nums">
              <span className="kcal">{macros.kcal}</span>{" "}
              <span className="text-caption font-medium text-muted">kcal</span>
            </span>
            <span className="text-caption font-normal text-graphite tabular-nums">
              {fmt(macros.protein)}P · {fmt(macros.carbs)}C · {fmt(macros.fat)}F
            </span>
            <span className={ROW_META_CLASS}>
              {sr === "their list" ? "from your list, the numbers you entered"
                : <KcalText text={`per 100 g: ${per100g.kcal} kcal · ${per100g.protein}P `
                    + `${per100g.carbs}C ${per100g.fat}F · ${sr.startsWith("label") ? sr : "USDA"}`} />}
              {massUnknown && <span className="text-muted" data-partial=""> · {PARTIAL_NOTE}</span>}
            </span>
          </section>
          {projection && <ProjectedDayTotals projection={projection} added={withMeal(macros)} />}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={mode === "meal" ? "Add a food to the meal" : "Log a food"}
      subtitle="Search ~460 common foods and your own list. Any amount." onClose={onClose}
      footer={
        <div className="flex flex-col gap-2.5">
          {mode === "meal" && (
            <Button variant="tertiary" block onClick={() => setView("meal")}>Back to the meal</Button>
          )}
          <Button variant="tertiary" block onClick={onSomethingElse}>Not here? Type it from the label…</Button>
          {commitNotice}
        </div>
      }>
      <div className="flex flex-col gap-4">
        {captureRow}
        {onRelog && mode === "food" && (
          <RecentMealsRow days={days ?? {}} slot={slot} at={at} busy={submitting || relogPending}
            onRelog={(entries, key) => void relogs.relog(entries, key)} />
        )}
        {blocked && <Notice tone="error" title={blocked} className="mb-2" />}
        {useCatalog ? (
          <>
            <FavoritesStrip onPick={(fav) => void handleFavoritePick(fav)} disabled={submitting || relogPending} />
            {favoriteNote && <Notice tone="neutral" title={favoriteNote} />}
            <CatalogSearch mine={mine} autoFocus onPick={pickCatalogRow} />
          </>
        ) : (
          <>
            <label className="flex flex-col gap-1.5">
              <span className={`pl-1.5 ${SECTION_LABEL_CLASS}`}>Search foods</span>
              <SearchField size="lg" value={query} onValueChange={setQuery} label="Search foods"
                placeholder="e.g. chicken, banana, chkn brst" autoFocus />
            </label>
            <div className="flex flex-col gap-2">
              {query.trim() && !hits.length && (
                <p className={`px-1.5 py-2 ${ROW_META_CLASS}`}>
                  Nothing matches. Try fewer letters, or type it from the label below.
                </p>
              )}
              {hits.map((h) => {
                const mineHit = h.source === "mine";
                return (
                  <button key={`${h.source}:${h.id}`} type="button" onClick={() => pick(h.id, h.source)}
                    className={`tap flex w-full items-center gap-3 px-3.5 py-3 text-left ${ROW_CLASS}`}
                    style={ROW_STYLE}>
                    <span className={`flex items-center justify-center ${mineHit ? BADGE_MINE_CLASS : BADGE_USDA_CLASS}`}
                      style={mineHit ? BADGE_MINE_STYLE : BADGE_USDA_STYLE}>
                      {mineHit ? "MINE" : "USDA"}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className={`truncate ${ROW_TITLE_CLASS}`}>{h.name}</span>
                      <span className={`tabular-nums ${ROW_META_CLASS}`}>
                        <KcalText text={rowServingLine({ offline: true, offlineSource: h.source, offlineFoodId: h.id }, mine)
                          ?? (mineHit ? "Your food" : "USDA")} />
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
