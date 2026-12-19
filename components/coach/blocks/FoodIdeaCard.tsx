"use client";
import { useRef, useState } from "react";
import CoachComposedCard from "@/components/CoachComposedCard";
import { mealKey } from "@/components/coach/ShellComposedCards";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { FoodIdeasBlockV1 } from "@/lib/coach/ui-blocks";
export default function FoodIdeaCard({ idea, ideas, blockId, ctx }: {
  idea: FoodIdeasBlockV1["ideas"][number]; ideas: FoodIdeasBlockV1["ideas"]; blockId: string; ctx: CoachBlockContext;
}) {
  const tapped = useRef(false), [spent, setSpent] = useState(false);
  if (spent) return null;
  const place = ctx.message?.composed?.findIndex((m) => mealKey(m) === mealKey(idea as ComposedMeal)) ?? -1;
  return <CoachComposedCard meal={idea} tz={ctx.tz} provenance={ctx.provenance} messageId={ctx.message?.id}
    cardIndex={place < 0 ? `b${ideas.indexOf(idea)}` : place} slate={ideas as unknown as ComposedMeal[]} slateId={blockId}
    onAction={(action: CoachAction) => { if (!tapped.current) { tapped.current = true; setSpent(true); ctx.applyAction(action); } }} />;
}
