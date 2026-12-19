"use client";

import { useEffect, useState } from "react";
import CatalogRecipeResults from "@/components/CatalogRecipeResults";
import GlassSelect from "@/components/ui/GlassSelect";
import { getCatalogRecipe, RecipeSearchError, searchCatalogRecipes } from "@/lib/recipe-catalog-client";
import { recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import type { RecipeCandidate, RecipeSearch } from "@/lib/recipe-catalog/types";
import Button from "@/components/ui/Button";
import Disclosure from "@/components/ui/Disclosure";
import Notice from "@/components/ui/Notice";
import SearchField from "@/components/ui/SearchField";
import { anyChip, carriesQuery, CHIP_LABELS, chipResults, CUISINE_CHIPS, NO_CHIPS, priceChipShown, withChips, type RecipeChips } from "@/lib/recipes/filter-chips";
import { formatUnknownError } from "@/lib/errors/user-message";

type Found = { recipes: RecipeCandidate[]; limitations: string[]; exactMatch: boolean; priceSeen?: boolean };
type Filters = { cuisine: string; maxMinutes: string; effort: "any" | "none" | "minimal"; chips: RecipeChips };

export default function RecipeDiscovery({ initialDate, initialSlotId, onPlanned }: {
  initialDate?: string; initialSlotId?: string; onPlanned?: () => void;
} = {}) {
  const [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [resultEpoch, setResultEpoch] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [maxMinutes, setMaxMinutes] = useState("");
  const [effort, setEffort] = useState<"any" | "none" | "minimal">("any");
  const [chips, setChips] = useState<RecipeChips>(NO_CHIPS);
  const [priceShown, setPriceShown] = useState(false);
  const [query, setQuery] = useState("");
  const [recipes, setRecipes] = useState<RecipeCandidate[]>([]);
  const [limitations, setLimitations] = useState<string[]>([]);
  const [exactMatch, setExactMatch] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [filtered, setFiltered] = useState(false);

  const { reader, stale } = useRecipeReader<Found>({
    apply: (result) => {
      setRecipes(result.recipes); setLimitations(result.limitations); setExactMatch(result.exactMatch);
      if (result.priceSeen !== undefined) {
        setPriceShown(result.priceSeen);
        if (!result.priceSeen) setChips((now) => (now.cheap ? { ...now, cheap: false } : now));
      }
      setResultEpoch(currentAccountOrNull()?.epoch ?? null);
    },
    judged: (result) => recipesJudgedNow(result.recipes),
  });

  const forAccount = (h: AccountHandle, load: (signal: AbortSignal) => Promise<Found>) => (signal: AbortSignal) =>
    load(signal).then((result) => {
      if (currentAccountOrNull()?.epoch !== h.epoch) throw new Error("Account changed.");
      return result;
    });

  useEffect(() => {
    const clear = () => {
      reader.clear(); setRecipes([]); setLimitations([]); setExactMatch(true); setQuery(""); setDraft("");
      setResultEpoch(null); setChips(NO_CHIPS); setPriceShown(false); setBusy(false); setError(null); setErrorCode(null);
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
      void reader.read(forAccount(account, (signal) => getCatalogRecipe(recipeId, signal)
        .then((recipe) => ({ recipes: [recipe], limitations: [], exactMatch: true })))).then((outcome) => {
        if (outcome.status === "superseded") return;
        setBusy(false);
        if (outcome.status === "failed") {
          setError(formatUnknownError(outcome.error, { subject: "Favorite recipe", fallback: "Favorite recipe could not load." }));
          return;
        }
        const name = outcome.value.recipes[0]?.name ?? "";
        setDraft(name); setQuery(name);
      });
    };
    window.addEventListener("catalog-recipe-open", open);
    return () => window.removeEventListener("catalog-recipe-open", open);
  }, [account, reader]);

  async function submitSearch(filters: Filters = { cuisine, maxMinutes, effort, chips }) {
    if (!account) return;
    if (filters.maxMinutes.trim() && (!Number.isSafeInteger(Number(filters.maxMinutes)) || Number(filters.maxMinutes) < 1)) {
      setError("Max minutes must be a whole number of at least 1."); setErrorCode(null); return;
    }
    const next = draft.trim();
    setBusy(true); setError(null); setErrorCode(null); setQuery(next || "All recipes");
    setRecipes([]); setExactMatch(true); setResultEpoch(null);
    setFiltered(Boolean(filters.cuisine.trim() || filters.maxMinutes.trim() || filters.effort !== "any" || anyChip(filters.chips)));
    const search: RecipeSearch = withChips({
      query: next, limit: 3,
      ...(filters.cuisine.trim() ? { cuisine: filters.cuisine.trim() } : {}),
      ...(filters.maxMinutes ? { maxMinutes: Number(filters.maxMinutes) } : {}),
      ...(filters.effort !== "any" ? { effort: filters.effort } : {}),
    }, filters.chips);
    const outcome = await reader.read(forAccount(account, (signal) => searchCatalogRecipes(search, signal).then((response) => {
      const priceSeen = priceChipShown(response.recipes);
      const active = priceSeen ? filters.chips : { ...filters.chips, cheap: false };
      const shown = chipResults(response.recipes, active, 3).slice(0, 3);
      return { recipes: shown, limitations: response.limitations, exactMatch: active.cheap ? carriesQuery(shown, next) : (response.exactMatch ?? true), priceSeen };
    })));
    if (outcome.status === "superseded") return;
    setBusy(false);
    if (outcome.status === "failed") {
      setError(formatUnknownError(outcome.error, { subject: "Recipes", fallback: "Recipes could not load." }));
      setErrorCode(outcome.error instanceof RecipeSearchError ? outcome.error.code : null);
    }
  }

  function resetFilters() {
    const cleared: Filters = { cuisine: "", maxMinutes: "", effort: "any", chips: NO_CHIPS };
    setCuisine(""); setMaxMinutes(""); setEffort("any"); setChips(NO_CHIPS);
    void submitSearch(cleared);
  }

  const chipKeys = (Object.keys(CHIP_LABELS) as (keyof RecipeChips)[]).filter((k) => k !== "cheap" || priceShown);
  const chip = (label: string, on: boolean, onClick: () => void) => (
    <Button key={label} size="sm" aria-pressed={on} variant={on ? "primary" : "secondary"} disabled={!account} className="shrink-0" onClick={onClick}>{label}</Button>
  );
  const showResults = query && !busy && !error && resultEpoch === account?.epoch;
  const reset = <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={resetFilters}>Reset filters</Button>;

  return <section id="discover-recipes" className="flex flex-col gap-3" aria-label="Find recipes">
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submitSearch(); }}>
      <SearchField size="lg" value={draft} onValueChange={setDraft} label="Recipe dish or ingredient" placeholder="Dish or ingredient" aria-busy={busy || undefined} />
      <div role="group" aria-label="Quick filters" className="-m-1.5 flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain p-1.5">
        {chipKeys.map((key) => chip(CHIP_LABELS[key], chips[key], () => { const next = { ...chips, [key]: !chips[key] }; setChips(next); void submitSearch({ cuisine, maxMinutes, effort, chips: next }); }))}
        {CUISINE_CHIPS.map((name) => {
          const on = cuisine.trim().toLowerCase() === name.toLowerCase();
          return chip(name, on, () => { const next = on ? "" : name; setCuisine(next); void submitSearch({ cuisine: next, maxMinutes, effort, chips }); });
        })}
      </div>
      {busy && <p role="status" className="ground-muted m-0 px-1 text-sm">Finding recipes…</p>}
      <Disclosure variant="row" size="sm" title="Recipe filters" bodyClassName="pb-2 text-sm">
        <div>
          <div data-filter-row className="grid grid-cols-3 gap-2">
            <label className="min-w-0 text-sm">Cuisine<input className="well mt-1 min-h-11 w-full min-w-0 px-2" value={cuisine} onChange={(e) => setCuisine(e.target.value)} /></label>
            <label className="min-w-0 text-sm">Max minutes<input type="number" min="1" className="well mt-1 min-h-11 w-full min-w-0 px-2" value={maxMinutes} onChange={(e) => setMaxMinutes(e.target.value)} /></label>
            <div className="min-w-0 text-sm"><span>Cooking effort</span><GlassSelect aria-label="Cooking effort" className="mt-1" value={effort}
              onChange={(v) => { const next = v as typeof effort; setEffort(next); if (query) void submitSearch({ cuisine, maxMinutes, effort: next, chips }); }}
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
    {showResults && filtered && recipes.length === 0 ? <div className="flex flex-col gap-2">
      <Notice tone="neutral" title="No recipes match these filters. Reset them to see every recipe your rules allow." />
      {limitations.length > 0 && <ul className="ground-muted m-0 list-disc pl-5 text-sm">{limitations.map((r, i) => <li key={i}>{r}</li>)}</ul>}
      {reset}
    </div> : showResults && <div className="flex flex-col gap-2">
      {!exactMatch && recipes.length > 0 && <Notice tone="neutral" title="No exact match, closest recipes" />}
      <CatalogRecipeResults stale={stale} blockId={`foods:${query}`} sourceEpoch={resultEpoch} recipes={recipes}
        limitations={limitations} initialDate={initialDate} initialSlotId={initialSlotId} onPlanned={onPlanned} />
    </div>}
  </section>;
}
