"use client";

import type { ReactNode } from "react";
import CappedList, { ListFooter } from "@/components/MyFoods.list";
import CardFrame from "@/components/ui/CardFrame";
import { aisleOf, groupByAisle } from "@/lib/foods/aisle";
import type { Food } from "@/lib/foods";

export const PREFERRED_TITLE = "Preferred shopping list";
export const FAVORITES_TITLE = "Your favorites";
export const sortStarredFirst = (foods: readonly Food[], isStarred: (food: Food) => boolean): Food[] =>
  [...foods].sort((a, b) => Number(isStarred(b)) - Number(isStarred(a)) || a.name.localeCompare(b.name));

export default function PreferredList({ foods, pilot, isStarred, renderRow, onAdd, aside }: {
  foods: readonly Food[]; pilot: boolean; isStarred: (food: Food) => boolean;
  renderRow: (food: Food, at: { last: boolean }) => ReactNode; onAdd: () => void; aside?: ReactNode;
}) {
  const groups = groupByAisle(sortStarredFirst(foods, isStarred), (f) => aisleOf({ name: f.name, role: f.role }));
  return <CardFrame size="md" title={pilot ? PREFERRED_TITLE : FAVORITES_TITLE} aside={aside}
    meta={foods.length === 0 ? "Nothing here yet." : `${foods.length} ${foods.length === 1 ? "food" : "foods"}`}>
    {groups.map((g) => <div key={g.aisle} className="flex min-w-0 flex-col" data-aisle={g.aisle}>
      <h3 className="m-0 pt-2 text-overline uppercase text-muted">{g.label}</h3>
      <CappedList items={g.items} keyOf={(f) => f.id} divided label={`${g.label} foods`} render={renderRow} />
    </div>)}
    <ListFooter add={{ label: "Add a favorite food", onAdd }} />
  </CardFrame>;
}
