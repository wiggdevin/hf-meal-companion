"use client";

import type { Macros } from "@/lib/types";
import dark from "./AfterDarkCards.module.css";

const MACROS = [
  { key: "protein", letter: "P", dot: dark.dotProtein },
  { key: "carbs", letter: "C", dot: dark.dotCarbs },
  { key: "fat", letter: "F", dot: dark.dotFat },
] as const;

export default function MealFigureLine({ macros, full }: { macros: Macros; full: boolean }) {
  if (!full) return <span data-compact-protein="" className={dark.protein}><span aria-hidden="true" className={dark.dotProtein} />{Math.round(macros.protein)} g protein</span>;
  return <span data-compact-macros="" className={dark.protein}>
    {MACROS.map(({ key, letter, dot }, i) => <span key={key} className={dark.macroItem}>{i > 0 && " "}<span aria-hidden="true" className={dot} />{letter} {Math.round(macros[key])}g</span>)}
  </span>;
}
