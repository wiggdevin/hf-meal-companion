"use client";

import { useMemo } from "react";
import SearchField from "@/components/ui/SearchField";
import { searchFoods, type SearchHit } from "@/lib/food-db";
import type { Food } from "@/lib/foods";

export default function RecipeFoodSearch({ query, mine, onQuery, onPick }: {
  query: string; mine: Record<string, Food>; onQuery: (query: string) => void; onPick: (hit: SearchHit) => void;
}) {
  const hits = useMemo(() => searchFoods(query, mine), [query, mine]);
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="pl-1.5 text-tiny font-normal text-graphite">Search foods</span>
        <SearchField value={query} onValueChange={onQuery} label="Search foods" placeholder="e.g. chicken, banana, chkn brst" />
      </label>
      {query.trim() !== "" && hits.length === 0 && <p className="px-1.5 text-tiny text-muted" role="status">Nothing matches. Try fewer letters.</p>}
      <div className="flex flex-col gap-2">
        {hits.map((hit) => (
          <button key={`${hit.source}:${hit.id}`} type="button" onClick={() => onPick(hit)} className="pill tap w-full rounded-[16px] text-left">
            <span className="pill-in flex items-center gap-3 rounded-[16px] px-3.5 py-3">
              <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] bg-fog text-tiny tracking-[0.04em] text-charcoal">
                {hit.source === "mine" ? "MINE" : "USDA"}
              </span>
              <span className="flex min-w-0 flex-grow flex-col gap-0.5">
                <span className="truncate text-caption font-normal text-charcoal">{hit.name}</span>
                <span className="truncate text-tiny font-normal text-muted">{hit.source === "mine" ? "Your food" : "Built in"}</span>
              </span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
