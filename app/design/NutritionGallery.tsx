"use client";
import DietBadge from "@/components/nutrition/DietBadge";
import { MacroBars, MacroDonut, MacroGauge } from "@/components/nutrition/charts";
import MacroIcon from "@/components/nutrition/MacroIcon";
import { MacroFigure, MacroLine, ProteinShort } from "@/components/nutrition/MacroText";
import RecipeFacets from "@/components/nutrition/RecipeFacets";
import type { MacroKey } from "@/components/nutrition/spec";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import type { DietFact } from "@/lib/recipes-hub/diet";
import RecipeResultCard from "@/components/RecipeResultCard";
import SummaryRow from "@/components/today/overview/SummaryRow";
import { FullPanel } from "@/components/today/LiveWidgetPanels";
import { GalleryBlock as B, GalleryCard as Card, GalleryMain } from "@/app/design/gallery-ui";
const est = (value: number) => ({ status: "estimated" as const, value, sourceRevisionId: null });
const ing = (seq: number, name: string, ref: string, g: number, state: "raw" | "cooked", n: number[]) => ({
  seq, name, foodRefId: ref, catalogFoodRevisionId: seq, quantity: g, unit: "g", grams: g, state, required: true,
  purchaseGrams: g, purchaseConversionStatus: "known" as const, allergenEvidence: {},
  nutrition: { kcal: est(n[0]), protein: est(n[1]), carbs: est(n[2]), fat: est(n[3]) } });
const GALLERY_RECIPE: RecipeCandidate = { sourceKind: "shared", recipeId: "gallery-skillet", revisionId: "gallery-skillet-1",
  publicationState: "published", withdrawalReason: null, name: "Chicken, carrot and quinoa skillet", cuisine: "American",
  dishTags: ["chicken", "quinoa", "dinner", "skillet"], activeMinutes: 15, totalMinutes: 25, effort: "minimal", servings: 3,
  yieldGrams: null, yieldStatus: "unknown", minServingFraction: 0.5, maxServingFraction: 2,
  ingredients: [ing(1, "carrots", "g1", 300, "raw", [123, 3, 29, 1]),
    ing(2, "roasted chicken breast", "g2", 420, "cooked", [693, 130, 0, 15])],
  steps: [{ seq: 1, text: "Cook the carrots in the oil for 10 minutes." },
    { seq: 2, text: "Add the chicken and quinoa and heat through." }],
  nutritionPerServing: { kcal: est(508), protein: est(51), carbs: est(44), fat: est(13) },
  source: { author: "Gallery kitchen", sourceUrl: null, rightsKind: "original", rightsRecord: "gallery",
    sourceRevision: "1", kitchenTested: false }, eligibility: { status: "eligible", reasons: [] } };
const SERVING = { kcal: 508, protein: 51, carbs: 44, fat: 13 }, TARGETS = { kcal: 1891, protein: 140, carbs: 180, fat: 65 };
const DAY = { kcal: 1148, protein: 105, carbs: 114, fat: 29 }, PARTIAL = { kcal: 1951, protein: 120, carbs: 160, fat: 30 };
const MACROS: MacroKey[] = ["kcal", "protein", "carbs", "fat"], FACETS = { cuisine: "American", minutes: 25, servings: 3 };
const FACTS: DietFact[] = ["high-protein", "vegan", "vegetarian", "gluten-free", "dairy-free", "contains-gluten", "contains-dairy"];
export default function NutritionGallery() {
  return <GalleryMain title="Nutrition" className="max-w-md gap-8 pb-10" headingClass="text-display font-light leading-none tracking-tight">
    <B title="Text" note="Figure bold in its ink, unit tight, label quiet. Spoken in full.">
      <Card label="Labels: abbr · word · letter · icon">{(["abbr", "word", "letter", "icon"] as const).map((l) => (
        <MacroLine key={l} values={SERVING} label={l} />))}</Card>
      <Card label="Partial counts · at least, at most (#21)"><MacroLine values={SERVING} bound="at-least" />
        <span className="text-tiny"><MacroFigure macro="kcal" value={743} bound="at-most" /> left</span>
        <span className="text-tiny"><ProteinShort gap={-12.4} /></span></Card>
      <Card label="Overview · partly measured day"><SummaryRow targets={TARGETS} consumed={PARTIAL} partial /></Card>
      <Card label="Day widget · partly measured day"><div className="matte glass-floor p-2">
        <FullPanel panel="kcalLeft" data={{ targets: TARGETS, consumed: { ...PARTIAL, kcal: 651 }, partial: true }} /></div></Card></B>
    <B title="Icons" note="Macros as the orbit's food forms; diet facts as glyphs.">
      <Card label="Macro icons"><span className="flex items-center gap-4">
        {MACROS.map((k) => <MacroIcon key={k} macro={k} size={22} />)}</span></Card>
      <Card label="Diet badges · label and icon">{(["label", "icon"] as const).map((v) => (
        <span key={v} className="flex flex-wrap gap-1.5">
          {FACTS.map((f) => <DietBadge key={f} fact={f} variant={v === "icon" ? "icon" : undefined} />)}</span>))}</Card></B>
    <B title="Graphs" note="Split of a serving's calories, or progress against the day's targets.">
      <Card label="Donut · split and progress"><span className="flex items-center gap-6">
        <MacroDonut values={SERVING} /><MacroDonut values={DAY} target={TARGETS.kcal} />
        <MacroDonut values={SERVING} size={44} thickness={6} center={<span />} /></span></Card>
      <Card label="Bars · horizontal and vertical"><MacroBars values={SERVING} />
        <MacroBars values={DAY} targets={TARGETS} only={MACROS} />
        <MacroBars values={DAY} targets={TARGETS} orientation="vertical" only={MACROS} /></Card>
      <Card label="Half-circle gauges (day)"><span className="flex justify-between">
        {MACROS.map((k) => <MacroGauge key={k} macro={k} value={DAY[k]} target={TARGETS[k]} />)}</span></Card></B>
    <B title="Recipe facets" note="Cuisine olive, time slate, servings rosewood: apart from the macro hues.">
      <Card label="Pill and line"><RecipeFacets {...FACETS} /><RecipeFacets {...FACETS} variant="line" /></Card></B>
    <B title="Adopted" note="Calories in the title row, facets as one line, three macro columns toward the day.">
      <RecipeResultCard recipe={GALLERY_RECIPE} expanded onExpandedChange={() => {}} /></B></GalleryMain>; }
