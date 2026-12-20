"use client";

import { useEffect, useState } from "react";
import CatalogRecipeResults from "@/components/CatalogRecipeResults";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import GlassSelect from "@/components/ui/GlassSelect";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { formatUnknownError } from "@/lib/errors/user-message";
import { getCatalogRecipe, RecipeSearchError, searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import { anyChip, carriesQuery, CHIP_LABELS, chipResults, CUISINE_CHIPS, NO_CHIPS, priceChipShown, withChips, type RecipeChips } from "@/lib/recipes/filter-chips";
import { recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";

type Found = { recipes: RecipeCandidate[]; limitations: string[]; exactMatch: boolean; priceSeen?: boolean };
type Filters = { cuisine: string; maxMinutes: string; effort: "any" | "none" | "minimal"; chips: RecipeChips };
const EMPTY_FILTERS: Filters = { cuisine: "", maxMinutes: "", effort: "any", chips: NO_CHIPS };
const EMPTY_RESULTS = { recipes: [] as RecipeCandidate[], limitations: [] as string[], exactMatch: true, epoch: null as number | null };

export default function RecipeDiscovery({ initialDate, initialSlotId, onPlanned }: {
  initialDate?: string; initialSlotId?: string; onPlanned?: () => void;
} = {}) {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [draft, setDraft] = useState(""), [query, setQuery] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [results, setResults] = useState(EMPTY_RESULTS);
  const [priceShown, setPriceShown] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null), [errorCode, setErrorCode] = useState<string | null>(null);
  const [filtered, setFiltered] = useState(false);
  const { reader, stale } = useRecipeReader<Found>({
    apply: (r) => {
      setResults({ recipes: r.recipes, limitations: r.limitations, exactMatch: r.exactMatch, epoch: currentAccountOrNull()?.epoch ?? null });
      if (r.priceSeen !== undefined) {
        setPriceShown(r.priceSeen);
        if (!r.priceSeen) setFilters((f) => (f.chips.cheap ? { ...f, chips: { ...f.chips, cheap: false } } : f));
      }
    },
    judged: (r) => recipesJudgedNow(r.recipes),
  });
  const forAccount = (h: AccountHandle, load: (signal: AbortSignal) => Promise<Found>) => (signal: AbortSignal) =>
    load(signal).then((r) => { if (currentAccountOrNull()?.epoch !== h.epoch) throw new Error("Account changed."); return r; });
  useEffect(() => {
    const clear = () => {
      reader.clear(); setResults(EMPTY_RESULTS); setQuery(""); setDraft("");
      setFilters((f) => ({ ...f, chips: NO_CHIPS })); setPriceShown(false); setBusy(false); setError(null); setErrorCode(null);
    };
    const ready = onAccountReady((next) => { clear(); setAccount(next); });
    const gone = onAccountGone(() => { clear(); setAccount(null); });
    return () => { ready(); gone(); };
  }, [reader]);
  useEffect(() => {
    const open = (event: Event) => {
      const recipeId = (event as CustomEvent<unknown>).detail;
      if (typeof recipeId !== "string" || !account) return;
      setBusy(true); setError(null);
      void reader.read(forAccount(account, (sig) => getCatalogRecipe(recipeId, sig).then((r) => ({ recipes: [r], limitations: [], exactMatch: true }))))
        .then((outcome) => {
          if (outcome.status === "superseded") return;
          setBusy(false);
          if (outcome.status === "failed") {
            setError(formatUnknownError(outcome.error, { subject: "Favorite recipe", fallback: "Favorite recipe could not load." })); return;
          }
          const name = outcome.value.recipes[0]?.name ?? ""; setDraft(name); setQuery(name);
        });
    };
    window.addEventListener("catalog-recipe-open", open);
    return () => window.removeEventListener("catalog-recipe-open", open);
  }, [account, reader]);
  async function submitSearch(nextFilters: Filters = filters) {
    if (!account) return;
    if (nextFilters.maxMinutes.trim() && (!Number.isSafeInteger(Number(nextFilters.maxMinutes)) || Number(nextFilters.maxMinutes) < 1)) {
      setError("Max minutes must be a whole number of at least 1."); setErrorCode(null); return;
    }
    const next = draft.trim();
    setBusy(true); setError(null); setErrorCode(null); setQuery(next || "All recipes"); setResults(EMPTY_RESULTS);
    setFiltered(Boolean(nextFilters.cuisine.trim() || nextFilters.maxMinutes.trim() || nextFilters.effort !== "any" || anyChip(nextFilters.chips)));
    const search: RecipeSearch = withChips({
      query: next, limit: 3, ...(nextFilters.cuisine.trim() ? { cuisine: nextFilters.cuisine.trim() } : {}),
      ...(nextFilters.maxMinutes ? { maxMinutes: Number(nextFilters.maxMinutes) } : {}),
      ...(nextFilters.effort !== "any" ? { effort: nextFilters.effort } : {}),
    }, nextFilters.chips);
    const outcome = await reader.read(forAccount(account, (sig) => searchCatalogRecipes(search, sig).then((response) => {
      const seen = priceChipShown(response.recipes), active = seen ? nextFilters.chips : { ...nextFilters.chips, cheap: false };
      const shown = chipResults(response.recipes, active, 3).slice(0, 3);
      return { recipes: shown, limitations: response.limitations, exactMatch: active.cheap ? carriesQuery(shown, next) : (response.exactMatch ?? true), priceSeen: seen };
    })));
    if (outcome.status === "superseded") return;
    setBusy(false);
    if (outcome.status === "failed") {
      setError(formatUnknownError(outcome.error, { subject: "Recipes", fallback: "Recipes could not load." }));
      setErrorCode(outcome.error instanceof RecipeSearchError ? outcome.error.code : null);
    }
  }
  const update = (patch: Partial<Filters>, run = false) => {
    const next = { ...filters, ...patch }; setFilters(next); if (run) void submitSearch(next);
  };
  const chipKeys = (Object.keys(CHIP_LABELS) as (keyof RecipeChips)[]).filter((k) => k !== "cheap" || priceShown);
  const chip = (label: string, on: boolean, onClick: () => void) => (
    <Button key={label} size="sm" aria-pressed={on} variant={on ? "primary" : "secondary"} disabled={!account} className="shrink-0" onClick={onClick}>{label}</Button>
  );
  const showResults = query && !busy && !error && results.epoch === account?.epoch;
  const reset = <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={() => { setFilters(EMPTY_FILTERS); void submitSearch(EMPTY_FILTERS); }}>Reset filters</Button>;
  return <section id="discover-recipes" className="flex flex-col gap-3" aria-label="Find recipes">
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submitSearch(); }}>
      <SearchField size="lg" value={draft} onValueChange={setDraft} label="Recipe dish or ingredient" placeholder="Dish or ingredient" aria-busy={busy || undefined} />
      <div role="group" aria-label="Quick filters" className="-m-1.5 flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain p-1.5">
        {chipKeys.map((key) => chip(CHIP_LABELS[key], filters.chips[key], () => update({ chips: { ...filters.chips, [key]: !filters.chips[key] } }, true)))}
        {CUISINE_CHIPS.map((name) => {
          const on = filters.cuisine.trim().toLowerCase() === name.toLowerCase();
          return chip(name, on, () => update({ cuisine: on ? "" : name }, true));
        })}
      </div>
      {busy && <p role="status" className="ground-muted m-0 px-1 text-sm">Finding recipes…</p>}
      <Disclosure variant="row" size="sm" title="Recipe filters" bodyClassName="pb-2 text-sm">
        <div>
          <div data-filter-row className="grid grid-cols-3 gap-2">
            <label className="min-w-0 text-sm">Cuisine<input className="well mt-1 min-h-11 w-full min-w-0 px-2" value={filters.cuisine} onChange={(e) => update({ cuisine: e.target.value })} /></label>
            <label className="min-w-0 text-sm">Max minutes<input type="number" min="1" className="well mt-1 min-h-11 w-full min-w-0 px-2" value={filters.maxMinutes} onChange={(e) => update({ maxMinutes: e.target.value })} /></label>
            <div className="min-w-0 text-sm"><span>Cooking effort</span><GlassSelect aria-label="Cooking effort" className="mt-1" value={filters.effort}
              onChange={(v) => update({ effort: v as Filters["effort"] }, Boolean(query))}
              options={[{ value: "any", label: "Any" }, { value: "none", label: "No cooking" }, { value: "minimal", label: "Minimal" }]} /></div>
          </div>
          <Button type="submit" className="mt-2" disabled={busy}>Apply filters</Button>
          <p className="ground-muted m-0 mt-2 text-sm">Avoided foods stay out of recipe results.</p>
        </div>
      </Disclosure>
    </form>
    {error && <Notice tone="error" title={error} />}
    {errorCode === "rule_review_required" && <a href="/foods#avoids" className="tap min-h-11 self-start text-sm underline">Review food rules in Avoids</a>}
    {errorCode === "conflicting_filters" && reset}
    {showResults && filtered && !results.recipes.length ? <div className="flex flex-col gap-2">
      <Notice tone="neutral" title="No recipes match these filters. Reset them to see every recipe your rules allow." />
      {results.limitations.length > 0 && <ul className="ground-muted m-0 list-disc pl-5 text-sm">{results.limitations.map((r, i) => <li key={i}>{r}</li>)}</ul>}
      {reset}
    </div> : showResults && <div className="flex flex-col gap-2">
      {!results.exactMatch && results.recipes.length > 0 && <Notice tone="neutral" title="No exact match, closest recipes" />}
      <CatalogRecipeResults stale={stale} blockId={`foods:${query}`} sourceEpoch={results.epoch ?? undefined} recipes={results.recipes}
        limitations={results.limitations} initialDate={initialDate} initialSlotId={initialSlotId} onPlanned={onPlanned} />
    </div>}
  </section>;
}
