"use client";
import { useEffect, useState } from "react";
import CatalogRecipeResults from "@/components/CatalogRecipeResults";
import Notice from "@/components/ui/Notice";
import { getCatalogRecipe, transientRecipeReadFailure } from "@/lib/recipe-catalog-client";
import { currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { useRecipeAccess } from "@/lib/recipe-access-client";
import { RECIPES_COMING_SOON } from "@/lib/recipe-pilot-copy";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { recipesJudgedNow, useRecipeReader } from "@/lib/recipes/recipe-freshness";
export default function RecipeResultsBlock({ blockId, recipes, limitations, exactMatch }: {
  blockId: string; recipes: RecipeCandidate[]; limitations?: string[]; exactMatch?: boolean;
}) {
  type Read = { epoch: number; recipes: RecipeCandidate[]; unavailable: string[] };
  const access = useRecipeAccess(), [account, setAccount] = useState<AccountHandle | null>(() => currentAccountOrNull());
  const [current, setCurrent] = useState<Read | null>(null), [revision, setRevision] = useState(0);
  const { reader, stale } = useRecipeReader<Read>({ apply: setCurrent, retryAsks: true, judged: (r) => recipesJudgedNow(r.recipes) });
  useEffect(() => {
    const reset = (next: AccountHandle | null) => { reader.clear(); setAccount(next); setCurrent(null); };
    const ready = onAccountReady(reset), gone = onAccountGone(() => reset(null));
    const onVisible = () => { if (document.visibilityState === "visible") { setCurrent(null); setRevision((v) => v + 1); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { ready(); gone(); document.removeEventListener("visibilitychange", onVisible); };
  }, [reader]);
  const ids = recipes.map((r) => `${r.recipeId}:${r.revisionId}`).join("|");
  useEffect(() => {
    if (!account || !access.enabled) return;
    const epoch = account.epoch;
    void reader.read((signal) => Promise.all(recipes.map(async (stored) => {
      try {
        const fresh = await getCatalogRecipe(stored.recipeId, signal);
        return fresh.publicationState === "published" && fresh.revisionId === stored.revisionId
          ? { recipe: fresh, unavailable: null }
          : { recipe: null, unavailable: `${stored.name}: the saved revision changed. Search again for the current recipe.` };
      } catch (cause) {
        if (transientRecipeReadFailure(cause)) throw cause;
        return { recipe: null, unavailable: `${stored.name}: source access could not be confirmed. Its saved details are hidden.` };
      }
    })).then((results): Read => {
      if (currentAccountOrNull()?.epoch !== epoch) throw new Error("Account changed.");
      return {
        epoch, recipes: results.flatMap((r) => (r.recipe ? [r.recipe] : [])),
        unavailable: results.flatMap((r) => (r.unavailable ? [r.unavailable] : [])),
      };
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account?.epoch, access.enabled, ids, revision]);
  if (!access.enabled) return <p role="status">{access.loading ? "Checking recipe access…" : RECIPES_COMING_SOON}</p>;
  if (!current || current.epoch !== account?.epoch) return <p role="status">Checking current recipe access…</p>;
  return <div className="flex flex-col gap-2">
    {exactMatch === false && current.recipes.length > 0 && <Notice tone="neutral" title="No exact match, closest recipes" />}
    <CatalogRecipeResults blockId={blockId} sourceEpoch={current.epoch} recipes={current.recipes} stale={stale}
      limitations={[...(limitations ?? []), ...current.unavailable,
        ...(!recipes.length && !(limitations?.length)
          ? ["Saved recipe details are unavailable. Search again for current recipes."] : [])]} />
  </div>;
}
