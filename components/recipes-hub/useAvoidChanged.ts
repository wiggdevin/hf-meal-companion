"use client";
/**
 * Whether an ingredient of this recipe was added to the Avoid rules since it was shown (the
 * `recipe-avoid-changed` event from components/RecipeDetails.tsx). Planning stops until a new search.
 * Matched by name family, as the mark itself is: "Noodles, cooked" put from another recipe holds "Noodles".
 */
import { useEffect, useState } from "react";
import { sameBaseName } from "@/lib/foods/base-name";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";

export function useAvoidChanged(recipe: Pick<RecipeCandidate, "ingredients">): boolean {
  const [changed, setChanged] = useState(false);
  useEffect(() => {
    const listen = (event: Event) => {
      const name = (event as CustomEvent<unknown>).detail;
      if (typeof name === "string" && recipe.ingredients.some((item) => sameBaseName(item.name, name)))
        setChanged(true);
    };
    window.addEventListener("recipe-avoid-changed", listen);
    return () => window.removeEventListener("recipe-avoid-changed", listen);
  }, [recipe]);
  return changed;
}
