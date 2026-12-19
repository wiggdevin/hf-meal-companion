"use client";

import DietBadge from "@/components/nutrition/DietBadge";
import { MacroBars, MacroDonut, MacroGauge } from "@/components/nutrition/charts";
import MacroIcon from "@/components/nutrition/MacroIcon";
import { MacroFigure, MacroLine, ProteinShort } from "@/components/nutrition/MacroText";
import RecipeFacets from "@/components/nutrition/RecipeFacets";
import type { MacroKey } from "@/components/nutrition/spec";
import type { DietFact } from "@/lib/recipes-hub/diet";
import RecipeResultCard from "@/components/RecipeResultCard";
import SummaryRow from "@/components/today/overview/SummaryRow";
import { FullPanel } from "@/components/today/LiveWidgetPanels";
import { GALLERY_RECIPE } from "@/app/design/gallery-fixtures";
import { GalleryBlock as B } from "@/app/design/gallery-ui";
import type { ReactNode } from "react";

const SERVING = { kcal: 508, protein: 51, carbs: 44, fat: 13 };
const TARGETS = { kcal: 1891, protein: 140, carbs: 180, fat: 65 };
const DAY = { kcal: 1148, protein: 105, carbs: 114, fat: 29 };
const PARTIAL = { kcal: 1951, protein: 120, carbs: 160, fat: 30 };
const MACROS: MacroKey[] = ["kcal", "protein", "carbs", "fat"];
const FACTS: DietFact[] = [
  "high-protein", "vegan", "vegetarian", "gluten-free", "dairy-free", "contains-gluten", "contains-dairy",
];
const FACETS = { cuisine: "American", minutes: 25, servings: 3 };
const Card = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="shell"><div className="surface flex flex-col gap-3 p-4">
    <span className="eyebrow text-muted">{label}</span>{children}
  </div></div>
);

export default function NutritionGallery() {
  return <main className="mx-auto flex w-full max-w-md flex-col gap-8 px-4 pb-10">
    <h1 className="m-0 text-display font-light leading-none tracking-tight text-charcoal">Nutrition</h1>
    <B title="Text" note="Figure bold in its ink, unit tight, label quiet. Spoken in full.">
      <Card label="Labels: abbr · word · letter · icon">
        {(["abbr", "word", "letter", "icon"] as const).map((l) => <MacroLine key={l} values={SERVING} label={l} />)}
      </Card>
      <Card label="Partial counts · at least, at most (#21)">
        <MacroLine values={SERVING} bound="at-least" />
        <span className="text-tiny"><MacroFigure macro="kcal" value={743} bound="at-most" /> left</span>
        <span className="text-tiny"><ProteinShort gap={-12.4} /></span>
      </Card>
      <Card label="Overview · partly measured day"><SummaryRow targets={TARGETS} consumed={PARTIAL} partial /></Card>
      <Card label="Day widget · partly measured day"><div className="matte glass-floor p-2">
        <FullPanel panel="kcalLeft" data={{ targets: TARGETS, consumed: { ...PARTIAL, kcal: 651 }, partial: true }} />
      </div></Card>
    </B>
    <B title="Icons" note="Macros as the orbit's food forms; diet facts as glyphs.">
      <Card label="Macro icons"><span className="flex items-center gap-4">{MACROS.map((k) => <MacroIcon key={k} macro={k} size={22} />)}</span></Card>
      <Card label="Diet badges · label and icon">
        <span className="flex flex-wrap gap-1.5">{FACTS.map((f) => <DietBadge key={f} fact={f} />)}</span>
        <span className="flex flex-wrap gap-1.5">{FACTS.map((f) => <DietBadge key={f} fact={f} variant="icon" />)}</span>
      </Card>
    </B>
    <B title="Graphs" note="Split of a serving's calories, or progress against the day's targets.">
      <Card label="Donut · split and progress"><span className="flex items-center gap-6">
        <MacroDonut values={SERVING} /><MacroDonut values={DAY} target={TARGETS.kcal} />
        <MacroDonut values={SERVING} size={44} thickness={6} center={<span />} />
      </span></Card>
      <Card label="Bars · horizontal and vertical">
        <MacroBars values={SERVING} /><MacroBars values={DAY} targets={TARGETS} only={MACROS} />
        <MacroBars values={DAY} targets={TARGETS} orientation="vertical" only={MACROS} />
      </Card>
      <Card label="Half-circle gauges (day)"><span className="flex justify-between">
        {MACROS.map((k) => <MacroGauge key={k} macro={k} value={DAY[k]} target={TARGETS[k]} />)}
      </span></Card>
    </B>
    <B title="Recipe facets" note="Cuisine olive, time slate, servings rosewood: apart from the macro hues.">
      <Card label="Pill and line"><RecipeFacets {...FACETS} /><RecipeFacets {...FACETS} variant="line" /></Card>
    </B>
    <B title="Adopted" note="Calories in the title row, facets as one line, three macro columns toward the day.">
      <RecipeResultCard recipe={GALLERY_RECIPE} expanded onExpandedChange={() => {}} />
    </B>
  </main>;
}
