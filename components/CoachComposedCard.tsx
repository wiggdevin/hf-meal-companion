"use client";

import { useRef, useState } from "react";
import Button from "@/components/ui/Button";
import ReasonChips from "@/components/meals/ReasonChips";
import { readReceipt } from "@/lib/coach/action-receipt";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import { clockNow, localDate } from "@/lib/coach/chat-state";
import type { ComposedMeal } from "@/lib/coach/compose";
import { currentAccountOrNull } from "@/lib/device/account";
import { MAX_TERMS } from "@/lib/coach/compose-terms";
import { mealProvenance } from "@/lib/coach/card-provenance";
import type { Provenance, SlotId } from "@/lib/types";
import { MealPanel } from "@/components/jados/MealPanel";
import KcalText from "@/components/ui/KcalText";
import AiLabel from "@/components/ui/AiLabel";
import { MEAL_TITLE } from "@/lib/design/meal-type";
import { occasionAt } from "@/lib/meals/occasion";
import { composedMealSignalEvents, SUGGESTION_CARD_RANKING_VERSION } from "@/components/signals/composed-meal-signals";
import { foodSignal, sendFoodSignals } from "@/lib/foods/signals-client";

export const FIT_FALLBACK = "This does not quite fit the slot";
export const slotLabel = (slot: string) => /^meal-[1-6]$/.test(slot) ? slot.replace("meal-", "Meal ") : slot;
export const cardActionId = (messageId: string, card: number | string, button: string) => `${messageId}:${card}:${button}`;
export const defaultSlot = (meal: ComposedMeal): string | null => meal.slot ?? meal.pendingSlots?.[0]?.slot ?? null;
export const isIncompleteDraft = (meal: Pick<ComposedMeal, "incomplete" | "items">) => !!meal.incomplete || meal.items.every((i) => i.grams === 0);
const itemsOf = (a: CoachAction) => JSON.stringify("items" in a ? a.items : null);
const dateOf = (a: CoachAction) => ("date" in a ? a.date : null);

export function composedActions(meal: ComposedMeal, slot: string | null, clock: { date: string; at: string }, newId: (b: string) => string): { log: CoachAction; slot: CoachAction | null; recipe: CoachAction } {
  const items: GroundedActionItem[] = meal.items.map(({ name, grams, foodRefId, catalogFoodRevisionId, kcalPer100g, proteinPer100g, carbsPer100g, fatPer100g, verdict }) => ({
    name, grams, foodRefId, catalogFoodRevisionId, kcalPer100g, proteinPer100g, carbsPer100g, fatPer100g, verdict,
  }));
  const flagged = meal.flagged;
  return {
    log: { kind: "log_meal", actionId: newId("log"), flagged, date: clock.date, slot: "snack", at: clock.at, items },
    slot: slot ? { kind: "set_slot_meal", actionId: newId(`slot:${slot}`), flagged, date: clock.date, slot: slot as SlotId, items } : null,
    recipe: { kind: "save_recipe", actionId: newId("recipe"), flagged, name: meal.wish.slice(0, 80), items },
  };
}

export const fitLine = (meal: Pick<ComposedMeal, "fitsTarget" | "fitNote" | "incomplete">): string | null =>
  meal.incomplete ? `Couldn't make a full meal from those: ${meal.incomplete.reason}` : meal.fitsTarget ? null : meal.fitNote ?? FIT_FALLBACK;

export function leftOutLine(meal: Pick<ComposedMeal, "leftOut">): string | null {
  const out = meal.leftOut ?? [];
  const named = (why: "over_limit" | "not_found") => out.filter((e) => e.why === why).map((e) => e.term).join(", ");
  const over = named("over_limit"), missing = named("not_found");
  const parts = [over && `Left out ${over}: I use up to ${MAX_TERMS} foods per meal.`, missing && `Left out ${missing}: no match you can eat.`].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

export default function CoachComposedCard({
  meal, onAction, tz, messageId, cardIndex = 0, newId = () => crypto.randomUUID(), now = () => new Date(),
  provenance, slate, slateId, rankingVersion = SUGGESTION_CARD_RANKING_VERSION,
}: {
  meal: ComposedMeal; tz: string; provenance?: Provenance; onAction: (action: CoachAction) => void;
  messageId?: string | null; cardIndex?: number | string; newId?: (b: string) => string; now?: () => Date;
  slate?: readonly ComposedMeal[]; slateId?: string; rankingVersion?: string;
}) {
  const offered = meal.pendingSlots ?? [], leftOut = leftOutLine(meal), fit = fitLine(meal);
  const [slot, setSlot] = useState<string | null>(defaultSlot(meal));
  const tapped = useRef(new Map<string, { action: CoachAction; card: string | null }>());
  if (!meal.items.length) return null;
  const incomplete = isIncompleteDraft(meal), swapped = meal.items.filter((i) => i.insteadOf), madeBy = mealProvenance(meal, provenance);

  const sameTap = (fresh: CoachAction): CoachAction => {
    const card = messageId ? cardActionId(messageId, cardIndex, "") : null;
    const button = fresh.kind === "set_slot_meal" ? fresh.slot : fresh.kind;
    const first = tapped.current.get(button);
    const same = first && (!first.card || !card || first.card === card) && itemsOf(first.action) === itemsOf(fresh);
    const keep = (action: CoachAction) => { tapped.current.set(button, { action, card: card ?? (same ? first.card : null) }); return action; };
    if (!same) return keep(fresh);
    const day = dateOf(fresh);
    if (dateOf(first.action) === day) return keep(first.action);
    const account = currentAccountOrNull();
    if (fresh.kind === "set_slot_meal" && day && account && readReceipt(account, first.action) === "failed") {
      return keep(card ? { ...fresh, actionId: `${fresh.actionId}:${day.slice(5).replace("-", "")}` } : fresh);
    }
    return { ...fresh, actionId: keep(first.action).actionId };
  };

  const emit = (pick: (a: ReturnType<typeof composedActions>) => CoachAction | null) => {
    const at = now();
    const fresh = pick(composedActions(meal, slot, { date: localDate(tz, at), at: clockNow(tz, at) },
      messageId ? (b) => cardActionId(messageId, cardIndex, b) : newId));
    if (!fresh) return;
    const action = sameTap(fresh); onAction(action);
    if (slate && slateId && (action.kind === "log_meal" || action.kind === "set_slot_meal")) {
      const occasion = meal.mealType ?? occasionAt(meal.mealClock, { slot });
      const events = composedMealSignalEvents({ slateId, surface: "suggestion_card", kind: "picked", slate, chosen: meal, occasion, rankingVersion });
      if (events.length) void sendFoodSignals(events.map((e) => foodSignal(e))).catch(() => {});
    }
  };

  return (
    <div className="shell"><div className="surface card-sm card-ivory flex flex-col generated-idea">
      {incomplete ? <h3 className={`m-0 ${MEAL_TITLE.compact}`}>Your meal</h3>
        : <MealPanel titleClass={MEAL_TITLE.compact} node={{ type: "meal", eyebrow: "Your meal", name: meal.items.slice(0, 2).map((i) => i.name).join(" + "), items: meal.items.map((i) => i.name), ...meal.totals }} />}
      <ReasonChips reasons={meal.reasons} className="self-start" />
      <ul className="m-0 list-none p-0">
        {meal.items.map((item) => (
          <li key={item.foodRefId} className="flex items-baseline justify-between gap-3 text-caption font-normal text-charcoal">
            <span className="min-w-0 truncate">{item.addedFor ? "+ " : ""}{item.name}{item.addedFor && <span className="font-normal text-muted"> for {item.addedFor}</span>}</span>
            <span className="font-normal text-muted">{item.grams} g</span>
          </li>
        ))}
      </ul>
      {!incomplete && <div className="text-caption text-graphite"><KcalText text={meal.fitsTarget ? "fits what is left" : `target ${Math.round(meal.target.kcal)} kcal`} /></div>}
      {fit && <p className="m-0 text-tiny font-normal text-warning">{fit}</p>}
      {leftOut && <p className="m-0 text-tiny font-normal text-warning">{leftOut}</p>}
      {(meal.rankNote || madeBy?.ai) && <div className="flex min-w-0 items-center justify-between gap-2">
        {meal.rankNote ? <p className="m-0 min-w-0 text-tiny font-normal text-primary">{meal.rankNote}</p> : <span />}<AiLabel provenance={madeBy} />
      </div>}
      {swapped.map((item) => <p key={`${item.foodRefId}-swap`} className="m-0 text-tiny font-normal text-muted">{item.name} instead of {item.insteadOf}</p>)}
      {meal.flagged.length > 0 && <p className="m-0 text-tiny font-normal text-warning">Off-plan: {meal.flagged.join(", ")}</p>}
      {!incomplete && slot && offered.length > 1 && <div className="flex flex-wrap gap-2">
        {offered.map((row) => <Button key={row.slot} size="sm" variant={slot === row.slot ? "primary" : "tertiary"} onClick={() => setSlot(row.slot)} aria-pressed={slot === row.slot}>{row.label}</Button>)}
      </div>}
      {!incomplete && <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => emit((a) => a.log)}>Log it</Button>
        {slot && <Button variant="secondary" onClick={() => emit((a) => a.slot)}>Put it in {slotLabel(slot)}</Button>}
        <Button variant="ghost" onClick={() => emit((a) => a.recipe)}>Save as recipe</Button>
      </div>}
    </div></div>
  );
}
