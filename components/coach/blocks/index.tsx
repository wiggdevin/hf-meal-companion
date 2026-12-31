import type { ReactElement } from "react";
import Chart from "@/components/coach/blocks/chart";
import Trend from "@/components/coach/blocks/nutrition-trend";
import BodyTrend from "@/components/coach/blocks/body-trend";
import Dietary from "@/components/coach/blocks/dietary_profile";
import Ideas from "@/components/coach/blocks/food_ideas";
import Search from "@/components/coach/blocks/food_search";
import Calendar from "@/components/coach/blocks/calendar_events";
import LogSearch from "@/components/coach/blocks/log_search"; import Gut from "@/components/coach/blocks/gut_checkin";
import Recipes from "@/components/coach/blocks/recipe_results";
import Photos from "@/components/coach/blocks/photos";
import PostDraft from "@/components/coach/blocks/post_draft";
import Products from "@/components/coach/blocks/products";
import Draft from "@/components/coach/blocks/log_draft";
import Replies from "@/components/coach/blocks/quick_replies";
import UiTree from "@/components/coach/blocks/ui";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import { isBodyChart } from "@/lib/coach/blocks/hydrate-body-chart";
import { uiBlockSchema, type NextActionChipBlockV1, type UiBlock } from "@/lib/coach/ui-blocks";
export const BLOCK_KINDS = [
  "log_draft", "chart", "quick_replies", "food_search", "food_ideas", "recipe_results", "ui",
  "dietary_profile_proposal", "next_action_chip", "gut_checkin", "photos", "post_draft", "products", "calendar_events", "log_search",
] as const;
const NEXT_PROMPT: Record<NextActionChipBlockV1["action"], string> = {
  log_meal: "Let's log my next meal.", confirm_rule: "Let's confirm that rule.", check_label: "Let's check that food's label.", pick_suggestion: "Show me suggestions.",
};
export function renderBlock(block: UiBlock | unknown, ctx: CoachBlockContext): ReactElement | null {
  const parsed = uiBlockSchema.safeParse(block);
  if (!parsed.success) {
    const v = block && typeof block === "object" ? (block as Record<string, unknown>) : null;
    if (v && BLOCK_KINDS.some((k) => k === v.kind) && v.v === 1 && typeof v.id === "string")
      console.warn(`Invalid coach block ${JSON.stringify({ kind: v.kind, id: v.id })}`);
    return null;
  }
  const b = parsed.data;
  if (b.kind === "log_draft") return <Draft key={b.id} block={b} ctx={ctx} />;
  if (b.kind === "chart" && isBodyChart(b.chart)) return <BodyTrend key={b.id} block={b} chart={b.chart} />;
  if (b.kind === "chart") return b.chart === "macros_trend" || b.chart === "kcal_week"
    ? <Trend key={b.id} block={b} /> : <Chart key={b.id} block={b} />;
  if (b.kind === "quick_replies") return <Replies key={b.id} block={b} ctx={ctx} />;
  if (b.kind === "food_search") return <Search key={b.id} block={b} ctx={ctx} />;
  if (b.kind === "recipe_results") return <Recipes key={b.id} blockId={b.id} recipes={b.recipes} limitations={b.limitations} exactMatch={b.exactMatch} />;
  if (b.kind === "ui") return <UiTree key={b.id} root={b.root} ctx={ctx} />;
  if (b.kind === "dietary_profile_proposal") return <Dietary key={b.id} block={b} />;
  if (b.kind === "next_action_chip") return ctx.isLatestAssistant ? <Replies key={b.id} ariaLabel="Next best action"
    block={{ v: 1, kind: "quick_replies", id: b.id, options: [b.label] }} ctx={{ ...ctx, sendText: () => ctx.sendText(NEXT_PROMPT[b.action]) }} /> : null;
  if (b.kind === "calendar_events") return <Calendar key={b.id} block={b} />;
  if (b.kind === "photos") return <Photos key={b.id} block={b} />;
  if (b.kind === "post_draft") return <PostDraft key={b.id} block={b} />;
  if (b.kind === "products") return <Products key={b.id} block={b} />; if (b.kind === "log_search") return <LogSearch key={b.id} block={b} />;
  return b.kind === "gut_checkin" ? <Gut key={b.id} block={b} ctx={ctx} /> : <Ideas key={b.id} block={b} ctx={ctx} />;
}
export type { LogDraftBlockV1, UiBlock } from "@/lib/coach/ui-blocks";
export type { CoachBlockContext, FoodBlockRef, LogDraftBlockContext, LogDraftCommit } from "@/components/coach/blocks/context";
