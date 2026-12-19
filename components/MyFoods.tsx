"use client";

import { Star } from "lucide-react";
import PreferredList from "@/components/foods/PreferredList";
import FoodSearchWatcher from "@/components/foods/FoodSearchWatcher";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import AddFoodSheet, { type FoodSearch } from "@/components/AddFoodSheet";
import FoodSheet from "@/components/FoodSheet";
import { foodToAvoid, withPerUnit, type Food, type FoodRole } from "@/lib/foods";
import { kcalPer100Label } from "@/lib/foods/display";
import {
  FOOD_MEMBERSHIP_SAVE_MESSAGE, FOOD_MEMBERSHIP_TRUNCATED_MESSAGE, FoodMembershipSaveError, FoodPartialSaveError,
  isLatestFoodMembershipIntent, reserveFoodMembershipIntent, saveFoodEdits, setFoodMembership, type FoodEditFields,
} from "@/lib/foods/prefs-client";
import { loadStore, setFoodNote, setFoodStatus, upsertFood } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { foodMarkQueued } from "@/lib/sync/queued-marks";
import { accountHandle, assertCurrent, currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { PRESS_SLOP_PX, swipeDismissDecision } from "@/lib/today/presentation";
import styles from "./MyFoods.module.css";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import CappedList, { ListFooter, type ListAdd } from "@/components/MyFoods.list";
import { useFoodFavorites } from "@/components/MyFoods.favorites";
import { useEatsRuleMarks } from "@/components/MyFoods.rule-marks";
import RuleMark from "@/components/ui/RuleMark";

const ROLE_DOT: Record<FoodRole, string> = {
  protein: "var(--color-gauge-protein)",
  carb: "var(--color-gauge-carbs)",
  fat: "var(--color-gauge-fat)",
};
const SECTION_TITLE = "section-title m-0 text-title font-semibold! tracking-heading-sm!";
const SECTION_COUNT = "ground-muted text-tiny font-normal";
const ROW_TITLE = "text-body font-semibold";
const ROW_META = "text-tiny font-normal text-muted";
const CARD_INSET = "px-4";
const REVEALED_PX = 72;
const REVEALED_WIDE_PX = 96;
const REMOVE_OFFSET_PX = 12;
const WILL_SYNC = "It will sync.";

type Stars = { isStarred: (food: Food) => boolean; toggle: (food: Food) => void };

function Dot({ role }: { role: FoodRole }) {
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-fog">
      <span style={{ width: 10, height: 10, borderRadius: 9999, background: ROLE_DOT[role] }} />
    </span>
  );
}

function StarToggle({ food, starred, onToggle, covered = false, className = "" }: {
  food: Food; starred: boolean; onToggle: () => void; covered?: boolean; className?: string;
}) {
  return (
    <button type="button" data-row-star aria-pressed={starred} onClick={onToggle}
      aria-label={`Star ${food.name.trim() || "this food"}`} aria-hidden={covered || undefined} tabIndex={covered ? -1 : undefined}
      className={`tap flex size-11 shrink-0 items-center justify-center rounded-full ${starred ? "text-primary" : "text-muted"} ${className}`.trim()}>
      <Star size={18} strokeWidth={1.6} fill={starred ? "currentColor" : "none"} aria-hidden="true" />
    </button>
  );
}

export function foodRowSwipeDecision(deltaX: number, deltaY: number): "reveal" | "remove" | null {
  const decision = swipeDismissDecision(deltaX, deltaY);
  return decision === "dismiss" ? "remove" : decision;
}

export function removeDragStyle(pull: number, width: number): { opacity: number; transform: string; width: number; transition: "none" } {
  const progress = Math.min(1, Math.max(0, pull) / width);
  return { opacity: progress, transform: `translate(${Math.round((1 - progress) * REMOVE_OFFSET_PX)}px, -50%)`, width: Math.max(width, Math.round(pull)), transition: "none" };
}

function removeCopy(food: Food): { text: string; label: string } {
  const list = food.status === "avoid" ? "Avoid" : food.status === "eats" ? "Favorites" : "Other foods";
  return { text: "Remove", label: `Remove ${food.name} from ${list}` };
}

function FoodRow({ food, last, editing, onOpen, onRemove, renderStatus, describe, stars }: {
  food: Food; last: boolean; editing: boolean; onOpen: () => void; onRemove?: () => void;
  renderStatus?: (food: Food) => ReactNode; describe?: boolean; stars?: Stars;
}) {
  const [revealed, setRevealed] = useState(false);
  const [dragX, setDragX] = useState<number | null>(null);
  const swipe = useRef<{ x: number; y: number; moved: boolean; captured: boolean } | null>(null);
  const suppressClick = useRef(false);
  const neutral = food.status === "neutral";
  const width = neutral ? REVEALED_WIDE_PX : REVEALED_PX;
  const rest = revealed ? -width : 0;
  const open = revealed || editing || dragX !== null;
  const status = renderStatus?.(food);
  const hasStatus = status != null && status !== false;
  const statusId = useId();
  const copy = removeCopy(food);

  return (
    <div className={`min-w-0 border-b ${last ? "border-transparent" : "border-hairline"}`}>
      <div className={`flex min-w-0 items-center ${styles.row}`} data-food-row={food.id}
        data-open={onRemove && open ? "true" : "false"} style={{ touchAction: onRemove ? "pan-y" : undefined }}
        onPointerDown={(e) => {
          suppressClick.current = false; swipe.current = null;
          if (!onRemove || (e.pointerType === "mouse" && e.button !== 0)) return;
          if (e.target instanceof Element && e.target.closest("[data-row-remove],[data-row-star]")) return;
          swipe.current = { x: e.clientX, y: e.clientY, moved: false, captured: false };
        }}
        onPointerMove={(e) => {
          const s = swipe.current; if (!s) return;
          const dx = e.clientX - s.x; const dy = e.clientY - s.y;
          if (Math.hypot(dx, dy) > PRESS_SLOP_PX) s.moved = true;
          if (!s.moved || Math.abs(dx) <= Math.abs(dy)) return;
          if (!s.captured) { s.captured = true; e.currentTarget.setPointerCapture?.(e.pointerId); }
          setDragX(Math.min(0, rest + dx));
        }}
        onPointerUp={(e) => {
          const s = swipe.current; swipe.current = null; setDragX(null);
          if (!s?.moved) return;
          suppressClick.current = true;
          if (!s.captured) return;
          const decision = foodRowSwipeDecision(rest + e.clientX - s.x, e.clientY - s.y);
          setRevealed(decision === "reveal");
          if (decision === "remove") onRemove?.();
        }}
        onPointerCancel={() => { swipe.current = null; setDragX(null); }}
        onClickCapture={(e) => {
          if (!suppressClick.current || e.detail === 0) { suppressClick.current = false; return; }
          suppressClick.current = false; e.stopPropagation();
        }}>
        <button type="button" onClick={revealed && !editing ? () => setRevealed(false) : onOpen}
          aria-label={`Edit ${food.name}`} aria-describedby={describe && hasStatus ? statusId : undefined}
          className={`tap flex min-w-0 flex-1 items-center gap-3 px-1 py-3 text-left ${styles.face}`}>
          <Dot role={food.role} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={`truncate ${ROW_TITLE} ${food.status === "avoid" ? "line-through" : ""}`}>
              {food.name.trim() || "Unnamed food"}
            </span>
            {food.note && <span className={`truncate italic ${ROW_META}`}>{food.note}</span>}
          </span>
          <span className={`shrink-0 tabular-nums ${ROW_META} ${onRemove ? styles.covered : ""}`}>
            <KcalText text={kcalPer100Label(food)} />
          </span>
        </button>
        {stars && <StarToggle food={food} starred={stars.isStarred(food)} onToggle={() => stars.toggle(food)}
          covered={!!onRemove && (revealed || editing)} className={onRemove ? styles.covered : ""} />}
        {onRemove && <button type="button" data-row-remove data-revealed={revealed || editing ? "true" : "false"}
          onClick={() => { setRevealed(false); onRemove(); }} aria-label={copy.label}
          className={`tap min-h-11 rounded-full text-tiny font-medium ${styles.remove} ${neutral ? styles.wide : ""}`}
          style={dragX === null ? undefined : removeDragStyle(-dragX, width)}>{copy.text}</button>}
      </div>
      {hasStatus && <div id={statusId} className="px-1 pb-2">{status}</div>}
    </div>
  );
}

function FoodList({ list, title, editing = false, onOpen, onRemove, renderStatus, describe, stars, add }: {
  list: Food[]; title: string; editing?: boolean; onOpen: (id: string) => void; onRemove?: (id: string) => void;
  renderStatus?: (food: Food) => ReactNode; describe?: boolean; stars?: Stars; add: ListAdd;
}) {
  if (list.length === 0) return <ListFooter add={add} />;
  return (
    <CappedList items={list} keyOf={(f) => f.id} divided label={title} add={add} inset={CARD_INSET}
      render={(f, { last }) => (
        <FoodRow food={f} last={last} editing={editing} onOpen={() => onOpen(f.id)}
          onRemove={onRemove ? () => onRemove(f.id) : undefined} renderStatus={renderStatus} describe={describe} stars={stars} />
      )} />
  );
}

function EditToggle({ title, editing, onToggle }: { title: string; editing: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={editing} onClick={onToggle}
      className={`tap -my-2 min-h-11 shrink-0 rounded-full px-3 text-caption ${editing ? "chip-on" : "text-muted"}`}>
      Edit <span className="sr-only">{title} list</span>
    </button>
  );
}

function useFoodsStore() {
  const [foods, setFoods] = useState<Record<string, Food> | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFoods(loadStore().foods);
    const onSynced = () => setFoods(loadStore().foods);
    window.addEventListener(SYNCED_EVENT, onSynced);
    const offGone = onAccountGone(() => setFoods(null));
    const offReady = onAccountReady(() => setFoods(loadStore().foods));
    return () => { window.removeEventListener(SYNCED_EVENT, onSynced); offGone(); offReady(); };
  }, []);
  return [foods, setFoods] as const;
}

function saved(foods: Record<string, Food>, id: string, setError: (message: string | null) => void, onAcknowledged?: (food: Food) => void): Record<string, Food> {
  const food = foods[id];
  if (food) {
    const h = currentAccountOrNull();
    setError(null);
    void setFoodMembership(food.name, food.status === "neutral" ? null : food.status, { acknowledge: true, food, note: null })
      .then((result) => {
        if (h && !isCurrent(h)) return;
        if (result) onAcknowledged?.(food);
        const notice = foodMembershipNotice(result);
        if (notice) setError(notice);
      }).catch((error: unknown) => { if (!h || isCurrent(h)) setError(foodMembershipError(error)); });
  }
  return foods;
}

const projectFoodEdit = (cur: Food, note: string, role: FoodRole, perUnit: Food["perUnit"], fields: FoodEditFields): Food => ({
  ...(fields.nutrition ? withPerUnit(cur, perUnit) : cur),
  note: fields.note ? note.trim() || undefined : cur.note,
  role: fields.role ? role : cur.role,
});

const SaveError = ({ message }: { message: string | null }) => (message ? <Notice tone="error" title={message} className="px-1.5" /> : null);
export const foodMembershipNotice = (result: { truncated: boolean } | null): string | null =>
  result?.truncated ? FOOD_MEMBERSHIP_TRUNCATED_MESSAGE : null;
export const foodMembershipError = (error: unknown): string =>
  error instanceof FoodMembershipSaveError || error instanceof FoodPartialSaveError ? error.message : FOOD_MEMBERSHIP_SAVE_MESSAGE;

function membershipCopy(food: Food, next: Food["status"]): string {
  if (next === "avoid") return `${food.name} moved to Avoid.`;
  if (next === "eats") return `${food.name} added to Favorites.`;
  if (food.status === "neutral") return `Marks cleared for ${food.name}.`;
  return `${food.name} removed from ${food.status === "avoid" ? "Avoid" : "Favorites"}.`;
}

function useMembershipChange(setFoods: (foods: Record<string, Food>) => void, setSaveError: (message: string | null) => void, onSaved?: (food: Food) => void) {
  const feedback = useActionFeedback();
  const latest = useRef(new Map<string, number>());
  function change(id: string, next: Food["status"]): void {
    const previous = loadStore().foods[id];
    if (!previous) return;
    const seq = (latest.current.get(id) ?? 0) + 1;
    latest.current.set(id, seq);
    const h = accountHandle();
    const moved = setFoodStatus(id, next).foods[id];
    let intent: ReturnType<typeof reserveFoodMembershipIntent> | undefined;
    const superseded = () => intent !== undefined && !isLatestFoodMembershipIntent(intent);
    const movedOn = () => loadStore().foods[id]?.status !== next;
    const untouched = () => !movedOn() && (!superseded() || loadStore().foods[id]?.updatedAt === moved.updatedAt);
    setFoods(loadStore().foods);
    setSaveError(null);
    let queued = false;
    void feedback.run(async () => {
      intent = reserveFoodMembershipIntent(moved.name, h);
      const result = await setFoodMembership(moved.name, next === "neutral" ? null : next, { acknowledge: true, food: moved, note: null, account: h, intent });
      const notice = foodMembershipNotice(result);
      if (notice && isCurrent(h)) setSaveError(notice);
      if (result && isCurrent(h)) onSaved?.(moved);
      queued = result === null && await foodMarkQueued(h, moved.name);
      return result;
    }, {
      kind: "change", queue: true, confirm: "notice", stale: () => !isCurrent(h) || superseded(),
      get successMessage() { return `${membershipCopy(previous, next)}${queued ? ` ${WILL_SYNC}` : ""}`; },
      failureMessage: foodMembershipError,
      undo: previous.status === next ? undefined : { action: () => { if (isCurrent(h) && !movedOn()) change(id, previous.status); } },
    }).then((outcome) => {
      if (!outcome.ok && isCurrent(h) && latest.current.get(id) === seq && untouched()) {
        setFoods(upsertFood({ ...loadStore().foods[id], status: previous.status }).foods);
      }
    });
  }
  return { change, feedback };
}

function FoodEditorSheets({
  foods, openFood, adding, targetStatus, search, listName, onCloseOpen, onCloseAdd, setFoods, setSaveError, membership, onAdded,
}: {
  foods: Record<string, Food> | null; openFood: Food | null; adding: boolean;
  targetStatus?: "avoid"; search?: FoodSearch; listName: string;
  onCloseOpen: () => void; onCloseAdd: () => void;
  setFoods: (foods: Record<string, Food>) => void; setSaveError: (msg: string | null) => void;
  membership: ReturnType<typeof useMembershipChange>; onAdded?: (food: Food) => void;
}) {
  return (
    <AnimatePresence>
      {openFood && (
        <FoodSheet key={openFood.id} food={openFood} onClose={onCloseOpen}
          onSetStatus={(status) => { membership.change(openFood.id, status); onCloseOpen(); }}
          onSetNote={(note) => setFoods(saved(setFoodNote(openFood.id, note).foods, openFood.id, setSaveError))}
          onSave={async ({ note, role, perUnit }) => {
            const h = accountHandle();
            try {
              const result = await saveFoodEdits(openFood, note, role, perUnit);
              assertCurrent(h);
              const cur = loadStore().foods[openFood.id] ?? openFood;
              setFoods(upsertFood(projectFoodEdit(cur, note, role, perUnit, { note: true, role: true, nutrition: true })).foods);
              return result;
            } catch (cause) {
              if (cause instanceof FoodPartialSaveError && isCurrent(h)) {
                const cur = loadStore().foods[openFood.id] ?? openFood;
                setFoods(upsertFood(projectFoodEdit(cur, note, role, perUnit, cause.saved)).foods);
              }
              throw cause;
            }
          }} />
      )}
      {adding && foods && (
        <AddFoodSheet key="add" existing={foods} targetStatus={targetStatus} search={search} onClose={onCloseAdd}
          onAdd={(food) => {
            const placed = targetStatus === "avoid" ? foodToAvoid(food) : food;
            const h = accountHandle();
            setFoods(upsertFood(placed).foods);
            setSaveError(null);
            void saveFoodEdits(placed, placed.note ?? "", placed.role, placed.perUnit, { ensureMembership: true }).then((result) => {
              if (!isCurrent(h)) return;
              onAdded?.(placed);
              const notice = foodMembershipNotice(result.membership);
              if (notice) setSaveError(notice);
              if (result.syncing) membership.feedback.notify({ tone: "success", message: `${placed.name} added to ${listName} on this phone. ${WILL_SYNC}` });
            }).catch((error: unknown) => { if (isCurrent(h)) setSaveError(foodMembershipError(error)); });
            onCloseAdd();
          }} />
      )}
    </AnimatePresence>
  );
}

const byName = (a: Food, b: Food) => a.name.localeCompare(b.name);
const ListSkeleton = () => <div className="h-40 rounded-[32px] bg-fog" />;

function GroupHeader({ title, n, as: Heading = "h3", action }: { title: string; n: number; as?: "h2" | "h3"; action?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-1.5">
      <Heading className={SECTION_TITLE}>{title}</Heading>
      <span className="flex items-baseline gap-1">
        <span className={SECTION_COUNT}>{`${n} ${n === 1 ? "food" : "foods"}`}</span>
        {action}
      </span>
    </div>
  );
}

function useFoodsListState<T>(emptyAdd: T, onSaved?: (food: Food) => void) {
  const [foods, setFoods] = useFoodsStore();
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<T>(emptyAdd);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const membership = useMembershipChange(setFoods, setSaveError, onSaved);
  useEffect(() => onAccountGone(() => { setOpen(null); setAdding(emptyAdd); setSaveError(null); setEditing(false); }), [emptyAdd]);
  return { foods, setFoods, open, setOpen, adding, setAdding, saveError, setSaveError, editing, setEditing, membership };
}

export default function EatsFoods({ shopping = false }: { shopping?: boolean }) {
  const { foods, setFoods, open, setOpen, adding, setAdding, saveError, setSaveError, editing, setEditing, membership } =
    useFoodsListState<FoodSearch | null>(null);
  const favorites = useFoodFavorites();
  const ruleMarks = useEatsRuleMarks(foods);
  const stars: Stars = { isStarred: favorites.isStarred, toggle: (food) => { void favorites.toggle(food); } };
  if (!foods) return <ListSkeleton />;

  const eats = Object.values(foods).filter((f) => f.status === "eats").sort(byName);
  const renderRuleMark = (food: Food) => { const mark = ruleMarks.markFor(food); return mark ? <RuleMark mark={mark} /> : null; };

  return (
    <MotionConfig reducedMotion="user">
      <FoodSearchWatcher take onSearch={(words) => { setOpen(null); setAdding({ words }); }} />
      <div className="flex flex-col gap-3">
        <SaveError message={saveError} />
        <SaveError message={favorites.error} />
        {ruleMarks.notice && <Notice tone={ruleMarks.notice.tone} title={ruleMarks.notice.title} className="px-1.5" />}
        <PreferredList foods={eats} pilot={shopping} isStarred={favorites.isStarred} onAdd={() => setAdding({ words: "" })}
          aside={eats.length > 0 ? <EditToggle title="favorites" editing={editing} onToggle={() => setEditing((v) => !v)} /> : undefined}
          renderRow={(f, { last }) => (
            <FoodRow food={f} last={last} editing={editing} onOpen={() => setOpen(f.id)}
              onRemove={() => membership.change(f.id, "neutral")} renderStatus={renderRuleMark} describe stars={stars} />
          )} />
      </div>
      <ActionFeedbackToast notice={membership.feedback.notice} onDismiss={membership.feedback.dismiss} />
      <FoodEditorSheets foods={foods} openFood={open ? foods[open] : null} adding={adding !== null} search={adding ?? undefined}
        listName="Favorites" onCloseOpen={() => setOpen(null)} onCloseAdd={() => setAdding(null)}
        setFoods={setFoods} setSaveError={setSaveError} membership={membership} />
    </MotionConfig>
  );
}

export function AvoidFoods({ renderAvoidStatus, onAvoidSaved }: {
  renderAvoidStatus?: (food: Food) => ReactNode; onAvoidSaved?: (food: Food) => void;
} = {}) {
  const { foods, setFoods, open, setOpen, adding, setAdding, saveError, setSaveError, editing, setEditing, membership } =
    useFoodsListState(false, onAvoidSaved);
  const avoid = foods ? Object.values(foods).filter((f) => f.status === "avoid").sort(byName) : [];

  return (
    <MotionConfig reducedMotion="user">
      <section className="flex flex-col gap-3">
        <SaveError message={saveError} />
        {!foods ? <ListSkeleton /> : (
          <div className="shell"><div className="surface flex flex-col">
            <div className="flex flex-col gap-2 px-4 pt-4 pb-2">
              <GroupHeader title="Can't eat right now" n={avoid.length} as="h2"
                action={avoid.length > 0 && <EditToggle title="Avoid" editing={editing} onToggle={() => setEditing((v) => !v)} />} />
              {avoid.length === 0 && (
                <p className="m-0 px-1.5 pb-2 text-caption text-muted">Nothing here. Add one below, or move a food here from Favorites.</p>
              )}
            </div>
            <FoodList list={avoid} title="foods to avoid" editing={editing} onOpen={setOpen}
              renderStatus={renderAvoidStatus} onRemove={(id) => { if (foods?.[id]) membership.change(id, "neutral"); }}
              add={{ label: "Add a food to avoid", onAdd: () => setAdding(true) }} />
          </div></div>
        )}
      </section>
      <ActionFeedbackToast notice={membership.feedback.notice} onDismiss={membership.feedback.dismiss} />
      <FoodEditorSheets foods={foods} openFood={open && foods ? foods[open] : null} adding={adding} targetStatus="avoid"
        listName="Avoid" onCloseOpen={() => setOpen(null)} onCloseAdd={() => setAdding(false)}
        setFoods={setFoods} setSaveError={setSaveError} membership={membership} onAdded={onAvoidSaved} />
    </MotionConfig>
  );
}
