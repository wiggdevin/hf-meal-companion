"use client";

import { Star } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig } from "motion/react";
import AddFoodSheet, { type FoodSearch } from "@/components/AddFoodSheet";
import FoodSheet from "@/components/FoodSheet";
import PreferredList from "@/components/foods/PreferredList";
import FoodSearchWatcher from "@/components/foods/FoodSearchWatcher";
import CappedList, { ListFooter } from "@/components/MyFoods.list";
import { useFoodFavorites } from "@/components/MyFoods.favorites";
import { useEatsRuleMarks } from "@/components/MyFoods.rule-marks";
import ActionFeedbackToast, { useActionFeedback } from "@/components/ui/ActionFeedback";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import RuleMark from "@/components/ui/RuleMark";
import { accountHandle, assertCurrent, currentAccountOrNull, isCurrent, onAccountGone, onAccountReady } from "@/lib/device/account";
import { foodToAvoid, withPerUnit, type Food, type FoodRole } from "@/lib/foods";
import { sameBaseName } from "@/lib/foods/base-name";
import { kcalPer100Label } from "@/lib/foods/display";
import { FOOD_MEMBERSHIP_SAVE_MESSAGE, FOOD_MEMBERSHIP_TRUNCATED_MESSAGE, FoodMembershipSaveError, FoodPartialSaveError,
  isLatestFoodMembershipIntent, reserveFoodMembershipIntent, saveFoodEdits, setFoodMembership,
  type FoodEditFields } from "@/lib/foods/prefs-client";
import { loadStore, setFoodNote, setFoodStatus, upsertFood } from "@/lib/store";
import { SYNCED_EVENT } from "@/lib/sync/client";
import { foodMarkQueued } from "@/lib/sync/queued-marks";
import { PRESS_SLOP_PX, swipeDismissDecision } from "@/lib/today/presentation";
import styles from "./MyFoods.module.css";

const ROLE_DOT: Record<FoodRole, string> = {
  protein: "var(--color-gauge-protein)", carb: "var(--color-gauge-carbs)", fat: "var(--color-gauge-fat)",
};
const ROW_META = "text-tiny font-normal text-muted";
const REVEALED_PX = 72, REVEALED_WIDE_PX = 96, REMOVE_OFFSET_PX = 12;
const WILL_SYNC = "It will sync.";
const byName = (a: Food, b: Food) => a.name.localeCompare(b.name);
const listLabel = (status: Food["status"]) =>
  status === "avoid" ? "Avoid" : status === "eats" ? "Favorites" : "Other foods";

type Stars = { isStarred: (food: Food) => boolean; toggle: (food: Food) => void };

export function foodRowSwipeDecision(deltaX: number, deltaY: number): "reveal" | "remove" | null {
  const decision = swipeDismissDecision(deltaX, deltaY);
  return decision === "dismiss" ? "remove" : decision;
}
export function removeDragStyle(
  pull: number, width: number,
): { opacity: number; transform: string; width: number; transition: "none" } {
  const progress = Math.min(1, Math.max(0, pull) / width);
  return {
    opacity: progress,
    transform: `translate(${Math.round((1 - progress) * REMOVE_OFFSET_PX)}px, -50%)`,
    width: Math.max(width, Math.round(pull)), transition: "none",
  };
}
export const foodMembershipNotice = (result: { truncated: boolean } | null): string | null =>
  result?.truncated ? FOOD_MEMBERSHIP_TRUNCATED_MESSAGE : null;
export const foodMembershipError = (error: unknown): string =>
  error instanceof FoodMembershipSaveError || error instanceof FoodPartialSaveError
    ? error.message : FOOD_MEMBERSHIP_SAVE_MESSAGE;

const membershipCopy = (food: Food, next: Food["status"]) => next === "avoid" ? `${food.name} moved to Avoid.`
  : next === "eats" ? `${food.name} added to Favorites.`
    : food.status === "neutral" ? `Marks cleared for ${food.name}.`
      : `${food.name} removed from ${listLabel(food.status)}.`;
const projectFoodEdit = (
  cur: Food, note: string, role: FoodRole, perUnit: Food["perUnit"], fields: FoodEditFields,
): Food => ({
  ...(fields.nutrition ? withPerUnit(cur, perUnit) : cur),
  note: fields.note ? note.trim() || undefined : cur.note,
  role: fields.role ? role : cur.role,
});
const EditToggle = ({ title, editing, onToggle }: { title: string; editing: boolean; onToggle: () => void }) => (
  <button type="button" aria-pressed={editing} onClick={onToggle}
    className={`tap -my-2 min-h-11 shrink-0 rounded-full px-3 text-caption ${editing ? "chip-on" : "text-muted"}`}>
    Edit <span className="sr-only">{title} list</span>
  </button>
);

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
  const starred = stars?.isStarred(food) ?? false;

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
          const dx = e.clientX - s.x, dy = e.clientY - s.y;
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
          <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-fog">
            <span style={{ width: 10, height: 10, borderRadius: 9999, background: ROLE_DOT[food.role] }} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className={`truncate text-body font-semibold ${food.status === "avoid" ? "line-through" : ""}`}>
              {food.name.trim() || "Unnamed food"}
            </span>
            {food.note && <span className={`truncate italic ${ROW_META}`}>{food.note}</span>}
          </span>
          <span className={`shrink-0 tabular-nums ${ROW_META} ${onRemove ? styles.covered : ""}`}>
            <KcalText text={kcalPer100Label(food)} />
          </span>
        </button>
        {stars && (
          <button type="button" data-row-star aria-pressed={starred} onClick={() => stars.toggle(food)}
            aria-label={`Star ${food.name.trim() || "this food"}`}
            aria-hidden={(!!onRemove && (revealed || editing)) || undefined}
            tabIndex={onRemove && (revealed || editing) ? -1 : undefined}
            className={`tap flex size-11 shrink-0 items-center justify-center rounded-full `
              + `${starred ? "text-primary" : "text-muted"} ${onRemove ? styles.covered : ""}`.trim()}>
            <Star size={18} strokeWidth={1.6} fill={starred ? "currentColor" : "none"} aria-hidden="true" />
          </button>
        )}
        {onRemove && (
          <button type="button" data-row-remove data-revealed={revealed || editing ? "true" : "false"}
            onClick={() => { setRevealed(false); onRemove(); }}
            aria-label={`Remove ${food.name} from ${listLabel(food.status)}`}
            className={`tap min-h-11 rounded-full text-tiny font-medium ${styles.remove} ${neutral ? styles.wide : ""}`}
            style={dragX === null ? undefined : removeDragStyle(-dragX, width)}>Remove</button>
        )}
      </div>
      {hasStatus && <div id={statusId} className="px-1 pb-2">{status}</div>}
    </div>
  );
}

function useFoodsListState<T>(emptyAdd: T, onSaved?: (food: Food) => void) {
  const [foods, setFoods] = useState<Record<string, Food> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<T>(emptyAdd);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const feedback = useActionFeedback();
  const latest = useRef(new Map<string, number>());

  useEffect(() => {
    const sync = () => setFoods(loadStore().foods);
    sync();
    window.addEventListener(SYNCED_EVENT, sync);
    const offReady = onAccountReady(sync);
    const offGone = onAccountGone(() => {
      setFoods(null); setOpen(null); setAdding(emptyAdd); setSaveError(null); setEditing(false);
    });
    return () => { window.removeEventListener(SYNCED_EVENT, sync); offGone(); offReady(); };
  }, [emptyAdd]);

  function change(id: string, next: Food["status"]): void {
    const previous = loadStore().foods[id];
    if (!previous) return;
    const seq = (latest.current.get(id) ?? 0) + 1;
    latest.current.set(id, seq);
    const h = accountHandle();
    const moved = setFoodStatus(id, next).foods[id];
    let intent: ReturnType<typeof reserveFoodMembershipIntent> | undefined, queued = false;
    const superseded = () => intent !== undefined && !isLatestFoodMembershipIntent(intent);
    const movedOn = () => loadStore().foods[id]?.status !== next;
    const untouched = () => !movedOn() && (!superseded() || loadStore().foods[id]?.updatedAt === moved.updatedAt);
    setFoods(loadStore().foods); setSaveError(null);
    void feedback.run(async () => {
      intent = reserveFoodMembershipIntent(moved.name, h);
      const result = await setFoodMembership(
        moved.name, next === "neutral" ? null : next, { acknowledge: true, food: moved, note: null, account: h, intent },
      );
      const notice = foodMembershipNotice(result);
      if (notice && isCurrent(h)) setSaveError(notice);
      if (result && isCurrent(h)) onSaved?.(moved);
      queued = result === null && await foodMarkQueued(h, moved.name);
      return result;
    }, {
      kind: "change", queue: true, confirm: "notice", stale: () => !isCurrent(h) || superseded(),
      get successMessage() { return `${membershipCopy(previous, next)}${queued ? ` ${WILL_SYNC}` : ""}`; },
      failureMessage: foodMembershipError,
      undo: previous.status === next ? undefined
        : { action: () => { if (isCurrent(h) && !movedOn()) change(id, previous.status); } },
    }).then((outcome) => {
      if (!outcome.ok && isCurrent(h) && latest.current.get(id) === seq && untouched()) {
        setFoods(upsertFood({ ...loadStore().foods[id], status: previous.status }).foods);
      }
    });
  }

  function handleMembershipResult(
    h: ReturnType<typeof currentAccountOrNull>, notice: string | null, onOk?: () => void,
  ) {
    if (h && !isCurrent(h)) return;
    onOk?.();
    if (notice) setSaveError(notice);
  }

  return {
    foods, setFoods, open, setOpen, adding, setAdding, saveError, setSaveError,
    editing, setEditing, feedback, change, handleMembershipResult,
  };
}

function FoodEditorSheets({
  state, openFood, isAdding, targetStatus, search, listName, onCloseAdd, onAdded,
}: {
  state: ReturnType<typeof useFoodsListState<FoodSearch | null>> | ReturnType<typeof useFoodsListState<boolean>>;
  openFood: Food | null; isAdding: boolean; targetStatus?: "avoid"; search?: FoodSearch;
  listName: string; onCloseAdd: () => void; onAdded?: (food: Food) => void;
}) {
  const { foods, setFoods, setOpen, setSaveError, feedback, change, handleMembershipResult } = state;
  const onCloseOpen = () => setOpen(null);
  return (
    <AnimatePresence>
      {openFood && (
        <FoodSheet key={openFood.id} food={openFood} onClose={onCloseOpen}
          onSetStatus={(status) => { change(openFood.id, status); onCloseOpen(); }}
          onSetNote={(note) => {
            const nextFoods = setFoodNote(openFood.id, note).foods;
            setFoods(nextFoods);
            const food = nextFoods[openFood.id];
            if (!food) return;
            const h = currentAccountOrNull();
            setSaveError(null);
            void setFoodMembership(food.name, food.status === "neutral" ? null : food.status,
              { acknowledge: true, food, note: null })
              .then((res) => handleMembershipResult(h, foodMembershipNotice(res)))
              .catch((err: unknown) => { if (!h || isCurrent(h)) setSaveError(foodMembershipError(err)); });
          }}
          onSave={async ({ note, role, perUnit }) => {
            const h = accountHandle();
            const apply = (fields: FoodEditFields) => {
              const cur = loadStore().foods[openFood.id] ?? openFood;
              setFoods(upsertFood(projectFoodEdit(cur, note, role, perUnit, fields)).foods);
            };
            try {
              const result = await saveFoodEdits(openFood, note, role, perUnit);
              assertCurrent(h); apply({ note: true, role: true, nutrition: true });
              return result;
            } catch (cause) {
              if (cause instanceof FoodPartialSaveError && isCurrent(h)) apply(cause.saved);
              throw cause;
            }
          }} />
      )}
      {isAdding && foods && (
        <AddFoodSheet key="add" existing={foods} targetStatus={targetStatus} search={search} onClose={onCloseAdd}
          onAdd={(food) => {
            const placed = targetStatus === "avoid" ? foodToAvoid(food) : food;
            const h = accountHandle();
            // An Avoid mark goes by name: another saved food of that name is off the plan now, not after the next sync.
            if (placed.status === "avoid") for (const other of Object.values(foods)) {
              if (other.id !== placed.id && other.status !== "avoid" && sameBaseName(other.name, placed.name)) setFoodStatus(other.id, "avoid");
            }
            setFoods(upsertFood(placed).foods); setSaveError(null);
            void saveFoodEdits(placed, placed.note ?? "", placed.role, placed.perUnit, { ensureMembership: true })
              .then((result) => {
                handleMembershipResult(h, foodMembershipNotice(result.membership), () => onAdded?.(placed));
                if (isCurrent(h) && result.syncing) {
                  feedback.notify({
                    tone: "success", message: `${placed.name} added to ${listName} on this phone. ${WILL_SYNC}`,
                  });
                }
              }).catch((err: unknown) => { if (isCurrent(h)) setSaveError(foodMembershipError(err)); });
            onCloseAdd();
          }} />
      )}
    </AnimatePresence>
  );
}

const SaveError = ({ message }: { message: string | null }) =>
  (message ? <Notice tone="error" title={message} className="px-1.5" /> : null);
const ListSkeleton = () => <div className="h-40 rounded-[32px] bg-fog" />;

export default function EatsFoods({ shopping = false }: { shopping?: boolean }) {
  const state = useFoodsListState<FoodSearch | null>(null);
  const { foods, open, setOpen, adding, setAdding, saveError, editing, setEditing, feedback, change } = state;
  const favorites = useFoodFavorites();
  const ruleMarks = useEatsRuleMarks(foods);
  const stars: Stars = { isStarred: favorites.isStarred, toggle: (food) => { void favorites.toggle(food); } };
  if (!foods) return <ListSkeleton />;

  const eats = Object.values(foods).filter((f) => f.status === "eats").sort(byName);
  const renderRuleMark = (food: Food) => {
    const mark = ruleMarks.markFor(food);
    return mark ? <RuleMark mark={mark} /> : null;
  };
  return (
    <MotionConfig reducedMotion="user">
      <FoodSearchWatcher take onSearch={(words) => { setOpen(null); setAdding({ words }); }} />
      <div className="flex flex-col gap-3">
        <SaveError message={saveError} /><SaveError message={favorites.error} />
        {ruleMarks.notice && (
          <Notice tone={ruleMarks.notice.tone} title={ruleMarks.notice.title} className="px-1.5" />
        )}
        <PreferredList foods={eats} pilot={shopping} isStarred={favorites.isStarred}
          onAdd={() => setAdding({ words: "" })}
          aside={eats.length > 0
            ? <EditToggle title="favorites" editing={editing} onToggle={() => setEditing((v) => !v)} /> : undefined}
          renderRow={(f, { last }) => (
            <FoodRow food={f} last={last} editing={editing} onOpen={() => setOpen(f.id)}
              onRemove={() => change(f.id, "neutral")} renderStatus={renderRuleMark} describe stars={stars} />
          )} />
      </div>
      <ActionFeedbackToast notice={feedback.notice} onDismiss={feedback.dismiss} />
      <FoodEditorSheets state={state} openFood={open ? foods[open] : null} isAdding={adding !== null}
        search={adding ?? undefined} listName="Favorites" onCloseAdd={() => setAdding(null)} />
    </MotionConfig>
  );
}

export function AvoidFoods({ renderAvoidStatus, onAvoidSaved }: {
  renderAvoidStatus?: (food: Food) => ReactNode; onAvoidSaved?: (food: Food) => void;
} = {}) {
  const state = useFoodsListState(false, onAvoidSaved);
  const { foods, open, setOpen, adding, setAdding, saveError, editing, setEditing, change } = state;
  const avoid = foods ? Object.values(foods).filter((f) => f.status === "avoid").sort(byName) : [];
  const add = { label: "Add a food to avoid", onAdd: () => setAdding(true) };

  return (
    <MotionConfig reducedMotion="user">
      <section className="flex flex-col gap-3">
        <SaveError message={saveError} />
        {!foods ? <ListSkeleton /> : (
          <div className="shell"><div className="surface flex flex-col">
            <div className="flex flex-col gap-2 px-4 pt-4 pb-2">
              <div className="flex items-baseline justify-between gap-3 px-1.5">
                <h2 className="section-title m-0 text-title font-semibold! tracking-heading-sm!">
                  Can&apos;t eat right now
                </h2>
                <span className="flex items-baseline gap-1">
                  <span className="ground-muted text-tiny font-normal">
                    {`${avoid.length} ${avoid.length === 1 ? "food" : "foods"}`}
                  </span>
                  {avoid.length > 0 && (
                    <EditToggle title="Avoid" editing={editing} onToggle={() => setEditing((v) => !v)} />
                  )}
                </span>
              </div>
              {!avoid.length && (
                <p className="m-0 px-1.5 pb-2 text-caption text-muted">
                  Nothing here. Add one below, or move a food here from Favorites.
                </p>
              )}
            </div>
            {!avoid.length ? <ListFooter add={add} /> : (
              <CappedList items={avoid} keyOf={(f) => f.id} divided label="foods to avoid" add={add} inset="px-4"
                render={(f, { last }) => (
                  <FoodRow food={f} last={last} editing={editing} onOpen={() => setOpen(f.id)}
                    renderStatus={renderAvoidStatus}
                    onRemove={() => { if (foods[f.id]) change(f.id, "neutral"); }} />
                )} />
            )}
          </div></div>
        )}
      </section>
      <ActionFeedbackToast notice={state.feedback.notice} onDismiss={state.feedback.dismiss} />
      <FoodEditorSheets state={state} openFood={open && foods ? foods[open] : null} isAdding={adding}
        targetStatus="avoid" listName="Avoid" onCloseAdd={() => setAdding(false)} onAdded={onAvoidSaved} />
    </MotionConfig>
  );
}
