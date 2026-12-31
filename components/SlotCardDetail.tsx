"use client";

import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { ArrowLeftRight, Minus, Plus, X } from "lucide-react";
import { ASSISTANT_NAME } from "@/lib/brand";
import { portionForName, rememberPortion, servingOf, servingOfDbFood } from "@/lib/catalog/serving";
import { getFoodDetail, openedVerdict, type CatalogRow } from "@/lib/catalog-client";
import { scanRulesStamp } from "@/lib/barcode/client";
import { CARD_SECTION } from "@/lib/design/meal-type";
import { FADES, MORPH } from "@/lib/design/motion";
import { dbFood } from "@/lib/food-db";
import { componentFor, type Food } from "@/lib/foods";
import { componentFromCatalog, type Per100g } from "@/lib/plan/catalog-component";
import { formatCount, ingredientQtyLabel, stepIngredientQty } from "@/lib/plan/ingredient-step";
import { addComponent, removeComponent, replaceComponent, setComponentQty, sumComponents } from "@/lib/plan/slot-override";
import type { FoodComponent, Macros, ResolvedSlot } from "@/lib/types";
import dark from "@/components/AfterDarkCards.module.css";
import CatalogSearch from "@/components/CatalogSearch";
import DayRings from "@/components/jados/DayRings";
import { lineRuleMarks, slotRuleMark } from "@/components/SlotRuleMarks";
import AutoHeight from "@/components/ui/AutoHeight";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import { ChevronIcon, SearchIcon } from "@/components/ui/icons";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import VerdictTags, { addVerdict, type Verdict } from "@/components/ui/VerdictTags";

export type DayTotals = { consumed: Macros; targets: Macros | null; partial?: boolean; loggedSlots?: readonly string[] };
type IngredientEditor = {
  foods: Record<string, Food>; onSave: (components: FoodComponent[]) => void | Promise<void>;
  draft: FoodComponent[] | null; onDraft: (next: FoodComponent[] | null) => void;
  saving: boolean; setSaving: (saving: boolean) => void;
  verdicts: Record<string, Verdict>; addPicked: (name: string, verdict: Verdict) => void;
};
type MarkedSlot = Pick<ResolvedSlot, "components" | "componentRuleMarks" | "eaten">;
const UNDO_MS = 5000;
const qtyText = (c: FoodComponent) => ingredientQtyLabel(c, portionForName(c.name), `${formatCount(c.qty)} ${c.unit}`);
const STEP_CLS = "relative flex size-7 shrink-0 items-center justify-center rounded-full text-graphite "
  + "transition-[background-color,transform] duration-150 before:absolute before:-inset-2 before:content-[''] "
  + "hover:bg-[rgb(var(--ink-rgb)/0.06)] active:scale-90 active:bg-[rgb(var(--ink-rgb)/0.1)] disabled:opacity-40";

export function useIngredientDraft(
  components: FoodComponent[], foods: Record<string, Food> | undefined, onSave: IngredientEditor["onSave"] | undefined,
) {
  const base = JSON.stringify(components);
  const [held, setHeld] = useState<{ base: string; components: FoodComponent[] } | null>(null);
  const [saving, setSaving] = useState(false);
  // Held here, not in the panel, so closing the card keeps the mark with the food.
  const [verdicts, setVerdicts] = useState<Record<string, Verdict>>({});
  if (held && held.base !== base) setHeld(null);
  const draft = held && held.base === base ? held.components : null;
  const editor: IngredientEditor | undefined = onSave
    ? { foods: foods ?? {}, onSave, draft, saving, setSaving, verdicts,
        addPicked: (name, verdict) => setVerdicts((v) => addVerdict(v, name, verdict)), onDraft: (n) => setHeld(n ? { base, components: n } : null) }
    : undefined;
  return { editor, draftMacros: editor && draft ? sumComponents(draft) : null };
}

const UndoRow = ({ name, onUndo }: { name: string; onUndo: () => void }) => (
  <div role="status" className="flex min-h-11 items-center gap-2 border-b border-hairline py-1">
    <span className="min-w-0 flex-1 truncate text-caption text-muted">Removed {name}</span>
    <Button variant="ghost" size="sm" onClick={onUndo} aria-label={`Undo remove ${name}`} className="-mr-2">Undo</Button>
  </div>
);
const StepButton = ({ label, disabled, onClick, children }: {
  label: string; disabled: boolean; onClick: () => void; children: ReactNode;
}) => <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className={STEP_CLS}>{children}</button>;

function pickCatalogComponent(
  name: string, per100g: Per100g, source: Parameters<typeof servingOf>[0],
  portions: { description: string; gramWeight: number; isDefault?: boolean }[],
): FoodComponent {
  const legacy = portions.find((i) => i.isDefault) ?? portions[0];
  const portion = servingOf(source).defaultPortion ?? (legacy ? { label: legacy.description, grams: legacy.gramWeight } : null);
  rememberPortion(name, portion);
  return componentFromCatalog(name, per100g, portion?.grams ?? 100);
}

function Ingredients({ id, components, editor, marked }: {
  id: string; components: FoodComponent[]; editor?: IngredientEditor; marked?: MarkedSlot;
}) {
  const working = editor?.draft ?? components, dirty = !!editor?.draft, saving = editor?.saving ?? false;
  const [searchError, setSearchError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<{ component: FoodComponent; index: number } | null>(null);
  const shown = dirty ? working : components, marks = marked ? lineRuleMarks(marked, shown) : [];
  const shownRef = useRef(shown);
  useEffect(() => { shownRef.current = shown; }, [shown]);
  useEffect(() => { if (!removed) return; const t = setTimeout(() => setRemoved(null), UNDO_MS); return () => clearTimeout(t); }, [removed]);

  const change = (next: FoodComponent[]) => { shownRef.current = next; setSaveError(null); editor?.onDraft(next); };
  const remove = (index: number) => {
    const component = shown[index]; if (!component) return;
    setRemoved({ component, index }); change(removeComponent(shown, index));
  };
  const undoRemove = () => {
    if (!removed) return;
    const cur = shownRef.current, at = Math.min(removed.index, cur.length);
    change([...cur.slice(0, at), removed.component, ...cur.slice(at)]); setRemoved(null);
  };
  const step = (index: number, dir: -1 | 1) => {
    const c = shown[index]; if (!c) return;
    const qty = stepIngredientQty(c, dir, portionForName(c.name));
    if (qty !== c.qty) change(replaceComponent(shown, index, setComponentQty(c, qty)));
  };
  async function add(row: CatalogRow) {
    if (!editor || saving) return;
    setSearchError(null);
    let next: FoodComponent | null = null, verdict: Verdict = row;
    if (row.offline && row.offlineFoodId) {
      if (row.offlineSource === "mine") {
        const food = editor.foods[row.offlineFoodId];
        if (food) next = componentFor(food, 1);
      } else {
        const food = dbFood(row.offlineFoodId);
        if (food) {
          const portion = servingOfDbFood(food).defaultPortion, p = food.per100g;
          next = componentFromCatalog(food.name, { protein: p.protein, carbohydrate: p.carbs, fat_total: p.fat, energy_kcal: p.kcal },
            portion?.grams ?? 100);
          rememberPortion(food.name, portion);
        }
      }
    } else if (row.catalogFoodId !== null) {
      try {
        const stamp = scanRulesStamp();
        const r = await getFoodDetail(row.catalogFoodId, row.revisionId === null ? {} : { revisionId: row.revisionId });
        if (r.kind === "ok" || r.kind === "cached") verdict = openedVerdict(row, r, stamp);
        if (r.kind === "ok") {
          const per100g: Per100g = Object.fromEntries(Object.entries(r.detail.per100g).map(([k, v]) => [k, v.amount]));
          next = pickCatalogComponent(r.detail.description, per100g, r.detail, r.detail.portions);
        } else if (r.kind === "cached") {
          next = pickCatalogComponent(r.revision.description, r.revision.per_100g, r.revision, r.revision.portions);
        }
      } catch { /* Keep draft on lookup failure. */ }
    }
    if (!next) { setSearchError("That food could not be read. Try another result."); return; }
    editor.addPicked(next.name, verdict);
    change(addComponent(shownRef.current, next));
  }
  async function save() {
    if (!editor || saving || !dirty) return;
    editor.setSaving(true); setSaveError(null);
    try { await editor.onSave(working); editor.onDraft(null); setRemoved(null); }
    catch { setSaveError("Changes were not saved. Try again."); }
    finally { editor.setSaving(false); }
  }
  return <section aria-labelledby={`${id}-ingredients`} className="meal-ingredients space-y-1">
    <h4 id={`${id}-ingredients`} className={`m-0 ${CARD_SECTION}`}>Ingredients</h4>
    <AutoHeight spring="gentle">
      <div className="grid grid-cols-[minmax(0,1fr)]">
        {shown.map((c, i) => <Fragment key={`${c.name}-${i}`}>
          {removed && removed.index === i && <UndoRow name={removed.component.name} onUndo={undoRemove} />}
          <div className={i < shown.length - 1 ? "border-b border-hairline" : ""} data-ingredient-line="">
            <div className="flex min-h-11 items-center gap-2 py-1">
              <span data-ingredient-name="" title={c.name}
                className="min-w-0 flex-1 line-clamp-2 break-words text-caption leading-snug text-on-charcoal">{c.name}</span>
              {editor ? <>
                <div className="meal-stepper flex shrink-0 items-center rounded-full">
                  <StepButton label={`Decrease ${c.name}`} disabled={saving} onClick={() => step(i, -1)}><Minus size={12} strokeWidth={1.6} aria-hidden="true" /></StepButton>
                  <span className="min-w-12 text-center text-tiny tabular-nums text-charcoal">{qtyText(c)}</span>
                  <StepButton label={`Increase ${c.name}`} disabled={saving} onClick={() => step(i, 1)}><Plus size={12} strokeWidth={1.6} aria-hidden="true" /></StepButton>
                </div>
                <button type="button" aria-label={`Remove ${c.name}`} disabled={saving} onClick={() => remove(i)}
                  className="tap -mr-3 flex size-11 shrink-0 items-center justify-center text-alert">
                  <X size={14} strokeWidth={2.2} aria-hidden="true" />
                </button>
              </> : <span className="meal-quantity shrink-0">{qtyText(c)}</span>}
            </div>
            <RuleMark mark={marks[i]} className="pb-2" />
            {editor?.verdicts[c.name] && <div className="flex flex-wrap gap-1.5 pb-2 empty:hidden"><VerdictTags {...editor.verdicts[c.name]} /></div>}
          </div>
        </Fragment>)}
        {removed && removed.index >= shown.length && <UndoRow name={removed.component.name} onUndo={undoRemove} />}
      </div>
      {editor && <div className="mt-1 space-y-3 border-t border-hairline pt-3">
        <CatalogSearch mine={editor.foods} maxResults={5} onPick={(row) => { void add(row); }} />
        {searchError && <Notice tone="error" title={searchError} />}
        {saveError && <Notice tone="error" title={saveError} />}
        {dirty && <div className="flex gap-2">
          <Button variant="tertiary" disabled={saving} onClick={() => { editor.onDraft(null); setRemoved(null); }}>Discard</Button>
          <Button variant="primary" className="flex-1" status={saving ? "pending" : undefined} onClick={() => { void save(); }}>
            Save ingredients
          </Button>
        </div>}
      </div>}
    </AutoHeight>
  </section>;
}

function MealDetail({ id, label, note, components, macros, dayTotals, prepMinutes, editor, marked, onAsk }: {
  id: string; label: string; note?: string; components: FoodComponent[]; macros: Macros; dayTotals?: DayTotals;
  prepMinutes?: number; editor?: IngredientEditor; marked?: MarkedSlot; onAsk?: () => void;
}) {
  const reduceMotion = useReducedMotion(), targets = dayTotals?.targets, present = useIsPresent();
  const nutrients = (["kcal", "protein", "carbs", "fat"] as const).flatMap((n) =>
    targets && targets[n] > 0 ? [{ nutrient: n, value: macros[n], target: targets[n] }] : []);
  const kcalShare = targets && targets.kcal > 0 ? Math.max(0, Math.round((macros.kcal / targets.kcal) * 100)) : null;
  const exit = reduceMotion ? { opacity: 0, transition: { duration: 0 } }
    : { opacity: 0, height: 0, transition: { ...MORPH.frame, opacity: { ...FADES.quick, delay: 0.25 } } };
  return <motion.div id={id} role="region" aria-label={`${label} details`} inert={!present} aria-hidden={present ? undefined : true}
    initial={reduceMotion ? false : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={exit}
    transition={reduceMotion ? { duration: 0 } : { ...MORPH.frame, opacity: MORPH.contentIn }}
    className="relative z-10 flow-root w-full basis-full overflow-clip">
    <div className="meal-detail-tray space-y-3">
      <Ingredients id={id} components={components} editor={editor} marked={marked} />
      {note && <section aria-labelledby={`${id}-note`} className="space-y-1">
        <h4 id={`${id}-note`} className={`m-0 ${CARD_SECTION}`}>Note</h4>
        <p className="m-0 whitespace-pre-line break-words text-caption leading-snug text-on-charcoal">{note}</p>
      </section>}
      <div>
        <Disclosure variant="row" size="sm" divider bodyClassName="" spring="gentle" title="Preparation" titleClassName={CARD_SECTION}
          aside={prepMinutes != null && prepMinutes > 0 ? `${prepMinutes} min` : undefined}>
          <div className="flex flex-col items-start gap-2 pb-3">
            {onAsk && <Button size="sm" variant="tertiary" onClick={onAsk}>{`Ask ${ASSISTANT_NAME} how to make it`}</Button>}
          </div>
        </Disclosure>
        {nutrients.length > 0 && <Disclosure variant="row" size="sm" divider bodyClassName="" spring="gentle" title="Daily share"
          titleClassName={CARD_SECTION} aside={kcalShare != null ? <><span className="kcal font-semibold">{kcalShare}%</span> of calories</> : undefined}>
          <div className="meal-share"><DayRings type="progress" items={nutrients} /></div>
        </Disclosure>}
      </div>
    </div>
  </motion.div>;
}

function FoldingActions({ children, ...motionProps }: React.ComponentProps<typeof motion.div>) {
  const present = useIsPresent();
  return <motion.div inert={!present} aria-hidden={present ? undefined : true} {...motionProps}>{children}</motion.div>;
}

export function MealCardFooter({
  label, expanded, controls, onToggle, onSearch, onAsk, inlineSearch, onAteElse, onSwap, eatenControl, focusOnMount, returnTo = "toggle",
}: {
  label: string; expanded: boolean; controls: string; onToggle: () => void; onSearch?: () => void; onAsk?: () => void;
  inlineSearch?: boolean; onAteElse?: () => void; onSwap?: () => void; eatenControl?: ReactNode; focusOnMount?: boolean;
  returnTo?: "swap" | "toggle";
}) {
  const reduceMotion = useReducedMotion(), toggleButton = useRef<HTMLButtonElement | null>(null);
  const swapButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const target = (returnTo === "swap" && swapButton.current) || toggleButton.current;
    const active = document.activeElement, grp = active?.closest("[data-card-group]");
    if (focusOnMount && (!active || active === document.body || (!!target && !!grp && grp === target.closest("[data-card-group]")))) {
      target?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fold = {
    initial: reduceMotion ? (false as const) : { opacity: 0, height: 0 }, animate: { opacity: 1, height: "auto" },
    exit: reduceMotion ? { opacity: 0, transition: { duration: 0 } }
      : { opacity: 0, height: 0, transition: { ...MORPH.frame, opacity: MORPH.contentOut } },
    transition: reduceMotion ? { duration: 0 } : { ...MORPH.frame, opacity: MORPH.contentIn },
  };
  return <div data-meal-actions="true" className="relative z-10 -mx-[18px] -mb-4 mt-0">
    <AnimatePresence initial={false}>
      {expanded && <FoldingActions key="more" className="overflow-clip" {...fold}>
        <div className="flex min-w-0 items-center gap-1.5 px-3 pt-3">
          {!inlineSearch && onSearch && <Button size="sm" onClick={onSearch} aria-label={`Search foods for ${label}`}
            leading={<SearchIcon size={16} />} className={dark.footerButton}><span>Search foods</span></Button>}
          <Button size="sm" onClick={onAsk} aria-label={`Ask ${ASSISTANT_NAME} about ${label}`}
            className={`shrink-0 ${dark.footerButton}`}><span>Ask {ASSISTANT_NAME}</span></Button>
          {onAteElse && <Button size="sm" onClick={onAteElse} aria-label={`Ate something else for ${label}`}
            className={dark.footerButton}><span>Ate something else</span></Button>}
        </div>
      </FoldingActions>}
    </AnimatePresence>
    <div data-meal-strip="" className={`${dark.strip} ${expanded ? "mt-3 border-t border-hairline" : ""}`}>
      <div data-strip-zone="eaten" className={dark.zone}>{eatenControl}</div>
      {onSwap && <div data-strip-zone="swap" className={dark.zone}>
        <button ref={swapButton} type="button" onClick={onSwap} aria-label={`Swap ${label}`} className={dark.zoneButton}>
          <ArrowLeftRight aria-hidden="true" size={17} strokeWidth={1.8} />Swap
        </button>
      </div>}
      <div data-strip-zone="details" className={dark.zone}>
        <button ref={toggleButton} type="button" aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
          aria-expanded={expanded} aria-controls={controls} onClick={(e) => { e.stopPropagation(); onToggle(); }} className={dark.zoneButton}>
          <ChevronIcon direction={expanded ? "up" : "down"} size={17} />{expanded ? "Less" : "Details"}
        </button>
      </div>
    </div>
  </div>;
}

export function useMealDetail(slot: ResolvedSlot, onOpenEdit: (() => void) | undefined, dayTotals?: DayTotals,
  onAsk?: () => void, editor?: IngredientEditor, previewMacros?: Macros | null, onAteElse?: () => void, footerFocus = false,
  strip?: { eatenControl?: ReactNode; onSwap?: () => void; returnTo?: "swap" | "toggle" }) {
  const [expanded, setExpanded] = useState(false), id = useId(), toggle = () => setExpanded((open) => !open);
  return {
    expanded, toggle, openEdit: () => onOpenEdit?.(),
    footer: <MealCardFooter label={slot.label} expanded={expanded} controls={id} onToggle={toggle}
      onSearch={onOpenEdit} onAsk={onAsk} onAteElse={onAteElse} inlineSearch={Boolean(editor)} focusOnMount={footerFocus}
      eatenControl={strip?.eatenControl} onSwap={strip?.onSwap} returnTo={strip?.returnTo} />,
    detail: expanded ? <MealDetail key="detail" id={id} label={slot.label} note={slot.note} components={slot.components}
      macros={previewMacros ?? slot.macros} dayTotals={dayTotals} prepMinutes={slot.meal?.prepMinutes} editor={editor} marked={slot} onAsk={onAsk} /> : null,
    ruleMark: slotRuleMark(slot, expanded),
  };
}
