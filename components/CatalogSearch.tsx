"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Tag, { type TagTone } from "@/components/ui/Tag";
import KcalText from "@/components/ui/KcalText";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import VerdictTags from "@/components/ui/VerdictTags";
import { PlusIcon } from "@/components/ui/icons";
import { createSearchController, toRows, type CatalogRow, type SearchResult } from "@/lib/catalog-client";
import { rowServingLine } from "@/lib/catalog/serving";
import { currentAccountOrNull, onAccountGone, onAccountReady } from "@/lib/device/account";
import { FAVORITES_CHANGED_EVENT, favoritesFirst } from "@/lib/favorites";
import { listFavorites } from "@/lib/favorites-client";
import type { Food } from "@/lib/foods";
import { readPrefRefCache } from "@/lib/foods/prefs-client";
import { onFoodRulesChanged } from "@/lib/foods/rules-epoch";
import { cachedFoodRef } from "@/lib/log-client";
import { SYNCED_EVENT } from "@/lib/sync/client";

type Stars = { refs: Set<string>; catalogFoodIds: Set<number> };
const NO_STARS: Stars = { refs: new Set(), catalogFoodIds: new Set() };
const SOURCE: Record<CatalogRow["sourceTile"], { label: string; tone: TagTone }> = {
  USDA: { label: "USDA", tone: "sage" }, MINE: { label: "Mine", tone: "olive" }, OFF: { label: "Open Food Facts", tone: "neutral" },
};
export const SourceTag = ({ tile }: { tile: CatalogRow["sourceTile"] }) =>
  <Tag tone={SOURCE[tile].tone} className="tracking-wide">{SOURCE[tile].label}</Tag>;

function useStars(): Stars {
  const [stars, setStars] = useState<Stars>(NO_STARS);
  useEffect(() => {
    let live = true, run = 0;
    const reload = () => {
      const mine = ++run;
      listFavorites().then((rows) => {
        if (!live || mine !== run) return;
        const foods = rows.filter((r) => r.kind === "food");
        setStars({ refs: new Set(foods.map((r) => r.id)), catalogFoodIds: new Set(foods.flatMap((r) => r.catalogFoodId == null ? [] : [r.catalogFoodId])) });
      }, () => { if (live && mine === run) setStars(NO_STARS); });
    };
    reload(); window.addEventListener(FAVORITES_CHANGED_EVENT, reload); window.addEventListener(SYNCED_EVENT, reload);
    const offGone = onAccountGone(() => { run += 1; setStars(NO_STARS); }), offReady = onAccountReady(reload);
    return () => { live = false; window.removeEventListener(FAVORITES_CHANGED_EVENT, reload); window.removeEventListener(SYNCED_EVENT, reload); offGone(); offReady(); };
  }, []);
  return stars;
}

export function useFavoritesFirst(mine: Record<string, Food>): (rows: CatalogRow[]) => CatalogRow[] {
  const stars = useStars();
  const fromFoods = useMemo(() => {
    const out = new Set<number>(), h = currentAccountOrNull();
    if (!stars.refs.size || !h) return out;
    for (const [foodId, refs] of Object.entries(readPrefRefCache(h.userId))) {
      const cid = mine[foodId]?.catalogFoodId;
      if (cid != null && (stars.refs.has(refs.userRefId) || (refs.catalogRefId !== undefined && stars.refs.has(refs.catalogRefId)))) out.add(cid);
    }
    return out;
  }, [stars, mine]);
  return (rows) => favoritesFirst(rows, (row) => {
    if (row.catalogFoodId === null || row.offPlan.length > 0 || row.prefStatus === "avoid") return false;
    if (stars.catalogFoodIds.has(row.catalogFoodId) || fromFoods.has(row.catalogFoodId)) return true;
    const ref = cachedFoodRef(`catalog:${row.catalogFoodId}`);
    return ref !== null && stars.refs.has(ref);
  });
}

/** Grows when the food rules change: the rows on screen were judged before that, so the same words are searched again. */
export function useRulesRound(): number {
  const [round, setRound] = useState(0);
  useEffect(() => {
    const off = onFoodRulesChanged(() => setRound((n) => n + 1));
    return () => { off(); };
  }, []);
  return round;
}

export default function CatalogSearch({ mine, autoFocus, onPick, maxResults, initialQuery = "" }: {
  mine: Record<string, Food>; autoFocus?: boolean; initialQuery?: string; onPick: (row: CatalogRow) => void; maxResults?: number;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<SearchResult>({ kind: "empty" });
  const [failed, setFailed] = useState(false);
  const controller = useMemo(() => createSearchController(), []), rankFavorites = useFavoritesFirst(mine);
  const latest = useRef(mine), asked = useRef("");
  useEffect(() => { latest.current = mine; });
  useEffect(() => () => controller.cancel(), [controller]);

  const onChange = (next: string) => {
    asked.current = next; setQuery(next); setFailed(false);
    controller.search(next, { mine: latest.current }).then((r) => { if (r !== null) setResult(r); }, () => { setFailed(true); setResult({ kind: "empty" }); });
  };
  // A search that came with the screen runs once, as if it had just been typed.
  const first = useRef(onChange);
  useEffect(() => { if (initialQuery) first.current(initialQuery); }, [initialQuery]);
  const round = useRulesRound();
  useEffect(() => { if (round > 0 && asked.current.trim()) first.current(asked.current); }, [round]);
  const rows = rankFavorites(toRows(result));

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5"><span className="pl-1.5 text-tiny font-normal text-graphite">Search foods</span>
        <SearchField value={query} onValueChange={onChange} label="Search foods" placeholder="e.g. chicken, rice" autoFocus={autoFocus} />
      </label>
      {result.kind === "offline" && <p className="px-1.5 text-tiny text-muted" role="status">
        {result.reason === "no_match" ? "Built-in foods — no catalog match for that search." : "Offline results — from the foods built into the app."}
        {result.reason === "no_catalog" && " The catalog is not available right now."} Your food rules were not checked.
      </p>}
      {failed && <Notice tone="attention" title="Search did not answer. Try again, or type it from the label." />}
      {query.trim() !== "" && !rows.length && !failed && <Notice tone="neutral" title="Nothing matches. Try fewer words, or type it from the label below." />}
      {rows.length > 0 && <div className="overflow-hidden rounded-2xl bg-field elev-0">
        {(maxResults === undefined ? rows : rows.slice(0, maxResults)).map((row, i) => (
          <button key={row.key} type="button" onClick={() => onPick(row)}
            className={`group flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left transition-colors duration-150 hover:bg-[rgb(var(--ink-rgb)/0.03)] active:bg-[rgb(var(--ink-rgb)/0.06)] ${i > 0 ? "border-t border-hairline" : ""}`}>
            <span className="flex min-w-0 flex-grow flex-col gap-1">
              <span className="truncate text-caption font-normal text-charcoal">{row.description}</span>
              <span className="flex min-w-0 items-center gap-1.5 text-tiny font-normal text-muted">
                <SourceTag tile={row.sourceTile} />
                <span className="truncate tabular-nums">
                  {row.brand ? `${row.brand} · ` : ""}
                  <KcalText text={rowServingLine(row, mine) ?? (row.offline ? (row.offlineSource === "mine" ? "Your food" : "Built in") : "per 100 g")} />
                </span>
                <VerdictTags offPlan={row.offPlan} unverified={row.unverified} />
              </span>
            </span>
            {(row.prefStatus !== null || row.qualityFlags.includes("energy_mismatch")) && <span className="flex shrink-0 items-center gap-1.5">
              {row.prefStatus && <Tag>{row.prefStatus === "eats" ? "Favored" : "Avoid"}</Tag>}
              {row.qualityFlags.includes("energy_mismatch") && <Tag tone="yellow" title="The source's calories and its macros disagree by more than 10%">Check kcal</Tag>}
            </span>}
            <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full text-graphite transition-colors duration-150 group-hover:bg-sage-wash group-hover:text-sage-ink group-active:bg-sage-wash group-active:text-sage-ink"><PlusIcon size={12} /></span>
          </button>
        ))}
      </div>}
      {maxResults !== undefined && rows.length > maxResults && <p className="m-0 px-1.5 text-tiny text-muted">Refine your search to see more matches.</p>}
    </div>
  );
}
