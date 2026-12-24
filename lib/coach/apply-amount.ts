"use client";
import type { CoachAction } from "@/lib/coach/actions";
import { itemLine } from "@/lib/coach/actions/copy";
import type { ApplyResult, UndoOutcome, UndoToken } from "@/lib/coach/apply-shared";
import { catalogNameMatches, foodNameKey } from "@/lib/coach/food-names";
import type { AccountHandle } from "@/lib/device/account";
import { findCard } from "@/lib/log/card-find";
import { correctableItems, correctPortions, type AmountChange, type CorrectionOutcome, type NotSentReason, type PortionWords } from "@/lib/log/correct-portion";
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
const whyNot = (o: Exclude<CorrectionOutcome, { status: "corrected" | "unchanged" }>) => (o.status === "not_sent" ? NOT_SENT[o.reason] : FAILED[o.status]);

const wordsOf = (name: string) => foodNameKey(name).split(/[ -]+/).map((word) => word.replace(/(?<=\w{2})s$/, ""));
/** The one food that they mean. "Oats" is "Rolled oats", and "rice" is not "Rice vinegar". Null when it could be two, or none. */
export function foodNamed(items: readonly LoggedItem[], said: string, meal: string): LoggedItem | null {
  const words = wordsOf(said);
  const ways: ((item: LoggedItem) => boolean)[] = [
    (item) => foodNameKey(item.name) === foodNameKey(said), (item) => catalogNameMatches(item.name, said),
    (item) => { const own = wordsOf(item.name.split(",")[0]); return words.includes(own.at(-1)!) && words.every((word) => own.includes(word)); },
    () => foodNameKey(meal) === foodNameKey(said),
  ];
  const found = ways.map((way) => items.filter(way)).find((some) => some.length > 0);
  return found?.length === 1 ? found[0] : null;
}

/** How each amount is stored now, for Undo. The card has no portion id. */
async function storedWords(h: AccountHandle, entryId: string): Promise<Map<unknown, Omit<PortionWords, "label">>> {
  const row = await getRow(h, "log_entries", entryId) as { items?: Record<string, unknown>[] } | undefined;
  return new Map((row?.items ?? []).map((i) => [i.id, { qty: Number(i.qty), unit: String(i.unit), portionId: typeof i.portion_id === "number" ? i.portion_id : null, wasEdited: i.was_edited === true }]));
}
const here = (entryId: string): { date: string; card: LoggedFood; items: LoggedItem[] } | null => {
  const found = findCard(loadStore().days, entryId);
  return found && { ...found, items: found.card.items ?? [] };
};

export async function applyCorrectAmount(action: AmountAction, account: AccountHandle): Promise<ApplyResult> {
  const fail = (reason: string): ApplyResult => ({ status: "failed", reason }), found = here(action.entryId);
  if (!found) return fail(NOT_HERE);
  const { date, card, items } = found, held = action.foods.map((food) => foodNamed(items, food.name, card.name));
  const unclear = held.findIndex((item, i) => !item || held.indexOf(item) !== i);
  if (unclear >= 0) return fail(`I could not tell which food is "${action.foods[unclear].name}". ${card.name} has ${items.map((i) => `${i.name} (${amountLabel(i)})`).join(", ")}.`);
  if (!held.every((item) => correctableItems(card).includes(item!))) return fail(typeof card.rev === "number" ? NOT_SENT.unsupported : NOT_SENT.not_synced);
  const words = await storedWords(account, action.entryId);
  const changes = held.map((item, i): AmountChange => ({ item: item!, grams: action.foods[i].grams }));
  const done = await correctPortions(account, { entryId: action.entryId, date, foods: items.length, changes });
  if (done.status === "unchanged") return fail("That is the amount that is logged already.");
  if (done.status !== "corrected") return fail(whyNot(done));
  const was = changes.flatMap(({ item, grams }) => {
    const before = words.get(item.id);
    return before ? [{ itemId: item.id, grams, before: { ...before, grams: item.grams!, label: item.portionLabel } }] : [];
  });
  return { status: "applied", token: { kind: "correct_amount", date, entryId: action.entryId, was }, notices: [`Before: ${changes.map(({ item }) => itemLine({ name: item.name, grams: item.grams! })).join(", ")}.`] };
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
