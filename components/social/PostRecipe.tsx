"use client";

import Disclosure from "@/components/ui/Disclosure";
import { creditLink, servingsOf } from "@/lib/social/recipe";
import type { SocialPostView } from "@/lib/social/types";

/** The recipe under a post: what goes in, how to make it, and whose it is. */
export default function PostRecipe({ post }: { post: SocialPostView }) {
  const recipe = post.recipePayload;
  if (!recipe) return post.kind === "recipe" ? <p className="m-0 text-tiny text-muted">Verified ingredients required to save to Recipes.</p> : null;
  const ings = recipe.ingredients ?? [], steps = recipe.steps ?? [], servings = servingsOf(recipe), link = creditLink(recipe.credit?.url);
  return (
    <>
      {ings.length > 0 ? (
        <p className="m-0 text-tiny text-muted">
          {servings > 1 && <b className="font-semibold">{`Makes ${servings} servings: `}</b>}
          {ings.map((i) => (typeof i.grams === "number" ? `${i.name} (${i.grams}g)` : i.name)).join(" · ")}
        </p>
      ) : <p className="m-0 text-tiny text-muted">Verified ingredients required to save to Recipes.</p>}
      {steps.length > 0 && (
        <Disclosure title={`How to make it · ${steps.length} ${steps.length === 1 ? "step" : "steps"}`} variant="row">
          <ol className="m-0 flex list-decimal flex-col gap-2 break-words pb-2 pl-5 text-body-md">
            {steps.map((step, i) => <li key={i}>{step}</li>)}
          </ol>
        </Disclosure>
      )}
      {recipe.credit && (
        <p className="m-0 break-words text-tiny text-muted">
          Recipe from {recipe.credit.name !== link?.site && recipe.credit.name}{link && (
            <>{recipe.credit.name !== link.site && " · "}<a href={link.href} target="_blank" rel="noopener noreferrer nofollow ugc"
              className="inline-flex min-h-11 items-center underline">{link.site}</a></>
          )}
        </p>
      )}
    </>
  );
}
