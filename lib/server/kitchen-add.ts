import "server-only";
/** Writes what a person typed about their kitchen. */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readKitchen } from "@/lib/server/at-home";
import { HttpError } from "@/lib/server/auth";
import { nameIdentity } from "@/lib/shopping/ingredient-identity";
import { readStock, type TypedRefusal, type TypedStock } from "@/lib/shopping/kitchen-typed";
import { putPantry } from "@/lib/shopping/repository";
import type { PantryItem } from "@/lib/shopping/types";
import { isCooked, weekKey } from "@/lib/shopping/week/foods";

/** Deterministic UUID v4 derived from batch requestId + index so `shopping_pantry.request_id` stays uuid-typed and retry-idempotent. */
export function itemRequestId(requestId: string, index: number): string {
  const hex = createHash("sha256").update(`${requestId}:${index}`).digest("hex").slice(0, 32);
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}-${hex.slice(20, 32)}`;
}
const cookedStock = (item: PantryItem) => isCooked({ name: item.name, cooked: item.identity.purchaseState === "cooked" || undefined });
/** The rows that already stand for this food, as the week adds them up: "Egg, whole, large" for eggs. A cooked one and a raw one are two stocks: their weights are not the same thing. */
function heldRows(food: TypedStock, held: readonly PantryItem[]): PantryItem[] {
  const cooked = isCooked({ name: food.name }), key = weekKey(food.name);
  return held.filter((item) => weekKey(item.name) === key && cookedStock(item) === cooked);
}
/** The words say what is at home now. So a food that is there already takes the new amount and no second row is made: typing the same again changes nothing.
 * Without an amount the row keeps the one it has, and counts as seen today. An amount that nobody can weigh ("1 bag") takes the old one away. */
export async function addTypedStock(client: SupabaseClient, userId: string, rows: readonly string[],
  requestId: string): Promise<{ written: PantryItem[]; failed: TypedRefusal[] }> {
  const { foods, refused } = readStock(rows), { items: held, whole } = foods.length ? await readKitchen(client, userId) : { items: [], whole: true };
  /** The amount that is there, for a food typed without one. Not when the meals could not be read: it can be eaten by now. */
  const kept = (item: PantryItem | undefined) => (whole && item?.confirmedGrams) || null;
  const written: PantryItem[] = [];
  let failed: TypedRefusal[] = refused;
  for (const [index, food] of foods.entries()) {
    // A food that only a list knows has no row to write on: it gets one now, and what is typed counts from here.
    const same = heldRows(food, held), [row, twin] = same.filter((item) => !item.bought), listed = same.find((item) => item.bought), id = itemRequestId(requestId, index);
    const refuse = (message: string) => { failed = [...failed, ...food.typed.map((name) => ({ name, message }))]; };
    // Writing one of the two would leave the other beside it, and the week would count both.
    if (twin) { refuse(`Your kitchen has "${row.name}" and "${twin.name}". Remove one, then type it again.`); continue; }
    try {
      written.push(row
        ? await putPantry(client, userId, { id: row.id, name: row.name, identity: row.identity, confirmedGrams: food.grams ?? (food.open ? null : kept(row)) }, row.revision, id)
        : await putPantry(client, userId, { name: listed?.name ?? food.name, identity: listed?.identity ?? nameIdentity(food.name), confirmedGrams: food.grams ?? (food.open ? null : kept(listed)) }, null, id));
    } catch (error) {
      if (!(error instanceof HttpError)) console.error("kitchen add: unexpected write failure", { error });
      refuse(error instanceof HttpError && error.status === 409 ? "It changed on another device. Try again." : "It did not save. Try again.");
    }
  }
  return { written, failed };
}
