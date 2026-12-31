// build_shopping_list: puts what the next days of the plan need on the shopping list. The plan and the food rules are read on the phone, as "Plan my week" on the Shop page does.
import { z } from "zod";
import { groundedBaseSchema, type GroundedBase } from "@/lib/coach/actions/fields";
import { clarify, passThrough } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";
import { MAX_DINERS } from "@/lib/shopping/diners";

/** What the Shop page offers (`lib/shopping/week/load.ts`, which is too big for this list). */
export const LIST_DAYS = 7, LIST_DAYS_MAX = 14;
const ANY = 400;
/** A line that the coach made, as it was then. */
export type MadeLine = { id: string; name: string; revision: number };
type Types = {
  kind: "build_shopping_list"; input: { kind: "build_shopping_list"; days?: number; people?: number };
  action: GroundedBase & { kind: "build_shopping_list"; days: number; people?: number };
  token: { kind: "build_shopping_list"; periodId: string; lines: MadeLine[] };
};

const count = z.number().int().min(1).max(ANY).optional();
const forDays = (days: number) => (days === 1 ? "for today" : `for ${days} days`);
export const buildShoppingList: ActionSpec<Types> = {
  kind: "build_shopping_list",
  input: z.object({ kind: z.literal("build_shopping_list"), days: count, people: count }),
  wire: {
    named: [], numbers: ["listDays", "people"], fields: { listDays: z.number().int().min(0).max(ANY), people: z.number().int().min(0).max(ANY) },
    numbersDoc: " with zero placeholders",
    // The date that every action gets is not for this one: the days start today.
    candidate: ({ kind, listDays, people }) => ({ kind, ...(listDays ? { days: listDays } : {}), ...(people ? { people } : {}) }),
  },
  replay: z.object({ ...groundedBaseSchema, kind: z.literal("build_shopping_list"), days: z.number().int().min(1).max(LIST_DAYS_MAX), people: z.number().int().min(1).max(MAX_DINERS).optional() }),
  ground: async ({ kind, days = LIST_DAYS, people }) => days > LIST_DAYS_MAX
    ? clarify(`I can put the next ${LIST_DAYS_MAX} days on your shopping list at most, so nothing changed. How many days do you want?`)
    : (people ?? 1) > MAX_DINERS ? clarify(`I can count for ${MAX_DINERS} people at most, so nothing changed. For how many people do you shop?`)
      : passThrough({ kind, days, ...(people ? { people } : {}) }),
  history: (a) => ` ${forDays(a.days)}${a.people ? `, ${a.people === 1 ? "1 person" : `${a.people} people`}` : ""}`,
  card: {
    title: (a) => `Your shopping list ${forDays(a.days)}`, pending: (a) => `Making your shopping list ${forDays(a.days)}`,
    lines: () => [],
  },
};

/** "Plan the dinner and make my list": the list comes last, once, so that it has that dinner. */
export const listLast = <A extends { kind: string }>(actions: readonly A[]): A[] => {
  const list = actions.findLast((a) => a.kind === buildShoppingList.kind);
  return list ? [...actions.filter((a) => a.kind !== buildShoppingList.kind), list] : [...actions];
};
