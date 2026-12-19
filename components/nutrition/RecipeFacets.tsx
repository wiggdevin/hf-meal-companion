import { Clock3, CookingPot, UsersRound } from "lucide-react";
import { displayMinutes } from "@/lib/recipes/preview-display";

export default function RecipeFacets({ cuisine, minutes, servings, variant = "pill", className = "" }: {
  cuisine: string | null; minutes: number | null; servings: number; variant?: "pill" | "line"; className?: string;
}) {
  const time = minutes === null ? "Time not recorded" : displayMinutes(minutes);
  const facets = [
    ...(cuisine ? [{ key: "cuisine", Icon: CookingPot, text: cuisine, spoken: `${cuisine} cuisine` }] : []),
    { key: "time", Icon: Clock3, text: time, spoken: minutes === null ? time : `Ready in ${time}` },
    { key: "servings", Icon: UsersRound, text: `Serves ${servings}`, spoken: `Serves ${servings}` },
  ];
  const itemCls = variant === "pill"
    ? "facet inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2 text-tiny font-medium text-graphite"
    : "inline-flex items-center gap-1 whitespace-nowrap text-tiny text-graphite";
  return <ul aria-label="At a glance" className={`m-0 flex list-none flex-wrap items-center p-0 ${variant === "pill" ? "gap-1.5" : "gap-x-3 gap-y-1"} ${className}`.trim()}>
    {facets.map(({ key, Icon, text, spoken }) => <li key={key} data-facet={key} className={itemCls}>
      <span className="sr-only">{spoken}</span>
      <Icon size={13} strokeWidth={1.6} aria-hidden="true" className="facet-glyph shrink-0" />
      <span aria-hidden="true">{text}</span>
    </li>)}
  </ul>;
}
