"use client";

/**
 * Which writes of a meal were only Dash's line edits and their Undos, one after the other (JG-024).
 * An emptied meal looks the same whether two removals emptied it or a swap came in between; only
 * this says which, so that a removed line goes back into its own meal and never into another.
 * Any other write (by hand, a swap, another device) ends the chain. No storage: no chain, and the
 * Undo falls back to what the lines themselves show.
 */
import { accountKey, isCurrent, type AccountHandle } from "@/lib/device/account";
import type { SlotId } from "@/lib/types";

const MEALS_KEPT = 50;
type Chains = [meal: string, writes: string[]][];
type Meal = { date: string; slot: SlotId };

const keyOf = (h: AccountHandle) => accountKey(h, "coach-line-chains");
const nameOf = ({ date, slot }: Meal) => `${date}:${slot}`;

function read(h: AccountHandle): Chains {
  try {
    const held = JSON.parse(localStorage.getItem(keyOf(h)) ?? "[]") as unknown;
    return Array.isArray(held) ? held.filter((row): row is Chains[number] => Array.isArray(row) && Array.isArray(row[1])) : [];
  } catch { return []; }
}

const writesOf = (h: AccountHandle, meal: Meal): string[] =>
  read(h).find(([name]) => name === nameOf(meal))?.[1] ?? [];

/** One line edit wrote the meal: `from` is the write it changed, `to` its own, `undone` the one it took back. */
export function noteLineWrite(h: AccountHandle, meal: Meal,
  { from, to, undone }: { from?: string; to?: string; undone?: string }): void {
  if (!isCurrent(h)) return;
  const before = writesOf(h, meal);
  const chain = from !== undefined && before.at(-1) === from ? before.filter((id) => id !== undone) : [];
  const others = read(h).filter(([name]) => name !== nameOf(meal));
  try {
    localStorage.setItem(keyOf(h), JSON.stringify(
      [...others, ...(to === undefined ? [] : [[nameOf(meal), [...chain, to]]])].slice(-MEALS_KEPT)));
  } catch { /* the last id is then not the meal's own, so the old chain says nothing */ }
}

/** Nothing but line edits changed the meal since `write`, up to what it holds `now`. */
export function onlyLinesSince(h: AccountHandle, meal: Meal, write: string | undefined, now: string | undefined): boolean {
  const chain = writesOf(h, meal);
  return write !== undefined && now !== undefined && chain.at(-1) === now && chain.includes(write);
}
