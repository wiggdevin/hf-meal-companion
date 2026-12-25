"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { itemLine } from "@/lib/coach/actions/copy";
import type { ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { foodNamed } from "@/lib/coach/food-names";
import type { AccountHandle } from "@/lib/device/account";
import { findCard } from "@/lib/log/card-find";
import { correctableItems, correctPortions, type AmountChange, type CorrectionOutcome, type NotSentReason } from "@/lib/log/correct-portion";
import { amountLabel } from "@/lib/log/mass";
import { loadStore } from "@/lib/store";
import { getRow } from "@/lib/sync/idb";
import type { LoggedFood, LoggedItem } from "@/lib/types";

type AmountAction = Extract<CoachAction, { kind: "correct_amount" }>;
type AmountToken = Extract<UndoToken, { kind: "correct_amount" }>;
const NOT_HERE = "That entry is not on this phone.", OTHER_WAY = "Delete the meal and log it again.";
const NOT_SENT: Record<NotSentReason, string> = {
  offline: "You are offline, so nothing changed. Try again when you are connected.",
  busy: "This meal is still being saved, so nothing changed. Try again in a moment.",
  note_waiting: "This meal is still being saved, so nothing changed. Try again in a moment.",
  not_synced: "This meal is still being saved, so nothing changed. Try again in a moment.",
  changed_here: "This meal changed in the meantime, so I left it alone. Look at it and ask me again.",
  unsupported: `The amounts in this meal cannot be corrected. ${OTHER_WAY}`,
  amount: "That is no amount that I can save.",
};
const FAILED: Record<Exclude<CorrectionOutcome["status"], "corrected" | "unchanged" | "not_sent">, string> = {
  changed_elsewhere: NOT_SENT.changed_here,
  removed: "This meal was removed, so there is nothing to correct.",
  stale_food: `The data of this food changed after you logged it, so its amount cannot be corrected. ${OTHER_WAY}`,
  refused: "That did not save. Nothing changed.",
  unconfirmed: "The app could not be reached, so this may not be saved. Look at the meal before you try again.",
};
type OldAmount = AmountToken["was"][number]["before"];
const inGrams = (grams: number): OldAmount => ({ grams, qty: grams, unit: "g", portionId: null, wasEdited: true, label: `${grams} g` });
const same = (a: number | null | undefined, b: number | undefined) => typeof a === "number" && Math.abs(a - b!) < 0.05;
const whyNot = (o: Exclude<CorrectionOutcome, { status: "corrected" | "unchanged" }>) => (o.status === "not_sent" ? NOT_SENT[o.reason] : FAILED[o.status]);

/** How each amount is stored now, for Undo. The card has no portion id. */
async function storedWords(h: AccountHandle, entryId: string, items: readonly LoggedItem[]): Promise<OldAmount[]> {
  const row = await getRow(h, "log_entries", entryId) as { items?: Record<string, unknown>[] } | undefined;
  return items.map((item) => {
    const kept = row?.items?.find((i) => i.id === item.id), grams = item.grams!;
    return kept ? { grams, label: item.portionLabel, qty: Number(kept.qty), unit: String(kept.unit), portionId: typeof kept.portion_id === "number" ? kept.portion_id : null, wasEdited: kept.was_edited === true } : inGrams(grams);
  });
}
const here = (entryId: string): { date: string; card: LoggedFood; items: LoggedItem[] } | null => {
  const found = findCard(loadStore().days, entryId);
  return found && { ...found, items: found.card.items ?? [] };
};

export async function applyCorrectAmount(action: AmountAction, account: AccountHandle): Promise<ApplyResult> {
  const fail = (reason: string): ApplyResult => ({ status: "failed", reason }), found = here(action.entryId);
  if (!found) return fail(NOT_HERE);
  const { date, card, items } = found, held = action.foods.map((food) => food.itemId ? items.find((i) => i.id === food.itemId) ?? null : foodNamed(items, food.name, card.name));
  if (held.some((item, i) => !item && action.foods[i].itemId)) return fail(NOT_SENT.changed_here);
  const unclear = held.findIndex((item, i) => !item || held.indexOf(item) !== i);
  if (unclear >= 0) return fail(`I could not tell which food is "${action.foods[unclear].name}". ${card.name} has ${items.map((i) => `${i.name} (${amountLabel(i)})`).join(", ")}.`);
  if (!held.every((item) => correctableItems(card).includes(item!))) return fail(typeof card.rev === "number" ? NOT_SENT.unsupported : NOT_SENT.not_synced);
  const now = held as LoggedItem[], wanted = action.foods.map((food) => food.grams), was = action.foods.map((food) => food.was);
  const applied = (old: OldAmount[]): ApplyResult => ({
    status: "applied", token: { kind: "correct_amount", date, entryId: action.entryId, was: now.map((item, i) => ({ itemId: item.id, grams: wanted[i], before: old[i] })) },
    notices: [`Before: ${old.map(({ grams }, i) => itemLine({ name: action.foods[i].itemId ? action.foods[i].name : now[i].name, grams })).join(", ")}.`],
  });
  // An earlier try was saved, and its answer got lost. How the old amounts were written is not known any more.
  if (now.every((item, i) => was[i] !== undefined && same(item.grams, wanted[i]))) return applied(was.map((grams) => inGrams(grams!)));
  if (now.some((item, i) => was[i] !== undefined && !same(item.grams, was[i]))) return fail(NOT_SENT.changed_here);
  const old = await storedWords(account, action.entryId, now);
  const done = await correctPortions(account, { entryId: action.entryId, date, foods: items.length, changes: now.map((item, i): AmountChange => ({ item, grams: wanted[i] })) });
  if (done.status === "unchanged") return fail("That is the amount that is logged already.");
  return done.status === "corrected" ? applied(old) : fail(whyNot(done));
}

export async function undoCorrectAmount(token: AmountToken, account: AccountHandle): Promise<UndoOutcome> {
  const found = here(token.entryId);
  if (!found) throw new Error(NOT_HERE);
  const changes = token.was.map(({ itemId, grams, before }) => {
    const item = found.items.find((i) => i.id === itemId);
    // The amount that the coach wrote, or the old one when an earlier Undo arrived after all.
    if (!item || ![grams, before.grams].includes(item.grams!)) throw new Error("This meal changed since, so Undo left it alone.");
    return { item, grams: before.grams, words: before };
  });
  const done = await correctPortions(account, { entryId: token.entryId, date: found.date, foods: found.items.length, changes });
  if (done.status === "unchanged") return { already: true };
  if (done.status !== "corrected") throw new Error(whyNot(done));
}
