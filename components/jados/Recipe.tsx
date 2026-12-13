"use client";

import Image from "next/image";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { ServingMacros } from "@/lib/recipes/swap-contract";
import { useAppearance } from "@/components/dash/use-appearance";
import { Art, Kit } from "./Kit";
import AskDash from "./AskDash";
import { BasketLink } from "./Basket";

/** The original artwork is a rice bowl. Other titles use the published photo or the brand stamp. */
export function RecipeArt({ name, photo }: { name: string; photo: string | null | undefined }) {
  const { look } = useAppearance();
  const words = name.toUpperCase().split(/\s+/).filter(Boolean).slice(-2);
  const size = Math.max(...words.map((word) => word.length));
  return <span className="jados recipe-print" aria-hidden="true"><span className={"kit " + look}>
    <span className="recipeArt">
      {photo ? <Image src={photo} width={736} height={920} alt="" sizes="400px" className="foodArt rounded-2xl" /> :
        <Art name={/\brice bowl\b/i.test(name) ? "dish" : "stamp-" + look} className="foodArt rounded-2xl" />}
      <span className={"bigType" + (size > 7 ? " long" : size > 4 ? " medium" : "")}>
        {words.map((word, i) => <span key={i}>{word}</span>)}
      </span>
      <small>JADOS / 07<br />RUN CLUB<br />KITCHEN</small>
    </span>
  </span></span>;
}

export function RecipeLabel({ recipe, serving, swapped, estimated }: {
  recipe: RecipeCandidate; serving: ServingMacros; swapped: boolean; estimated: boolean;
}) {
  const n = (v: number | null) => v == null ? "—" : Math.round(v);
  return <Kit className="recipe-panel" screen="detail">
    <div className="label foil" role="group" aria-label="Serving nutrition">
      <div className="crimp" aria-hidden="true" />
      <div className="labelSticker"><b>01 / SERVE</b><span>{estimated ? "ESTIMATE" : "PUBLISHED"}</span></div>
      <div className="specText">{n(serving.kcal)} KCAL &nbsp; {n(serving.protein)} G PRO<br />
        {n(serving.carbs)} G CARB &nbsp; {n(serving.fat)} G FAT</div>
      <span className="logo" aria-hidden="true">JADOS</span>
      <div className="codeGrid" aria-hidden="true">{Array.from({ length: 100 }, (_, i) =>
        <i key={i} className={Math.sin(i * 241) > .05 ? "printed" : ""} />)}</div>
    </div>
    {!swapped && <div className="recipeActions row">
      <BasketLink recipe={recipe} />
      <AskDash flow="basket" title={recipe.name} context={recipe.ingredients.map((item) =>
        item.name + " · " + item.quantity + " " + item.unit).join("\n")} label="Ask Dash about this recipe" />
    </div>}
  </Kit>;
}
