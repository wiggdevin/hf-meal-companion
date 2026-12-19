import CoachComposedCard from "@/components/CoachComposedCard";
import type { CoachShellMessage } from "@/components/coach/attachments/shell-state";
import type { CoachAction } from "@/lib/coach/actions";
import type { SourcedMeal } from "@/lib/coach/chat-state";
import type { ComposedMeal } from "@/lib/coach/compose";
export const mealKey = (m: ComposedMeal) =>
  JSON.stringify([m.wish, m.slot ?? null, m.anchorProtein ?? null, m.items.map((i) => [i.foodRefId, i.grams])]);
export function footerMeals(composed: readonly SourcedMeal[], reply: CoachShellMessage | undefined, blocksShown: boolean) {
  const shown = new Set(blocksShown ? (reply?.blocks ?? []).flatMap((b) =>
    b.kind === "food_ideas" ? b.ideas.map((idea) => mealKey(idea as ComposedMeal)) : []) : []);
  return composed.map((meal, index) => ({ meal, index })).filter(({ meal }) => !shown.has(mealKey(meal)));
}
export default function ShellComposedCards({ composed, messages, blocksShown, tz, onAction }: {
  composed: readonly SourcedMeal[]; messages: readonly CoachShellMessage[]; blocksShown: boolean; tz: string;
  onAction: (action: CoachAction, cardIndex: number, messageId: string | null) => void;
}) {
  const reply = messages.findLast((m) => m.role === "assistant");
  return <>{footerMeals(composed, reply, blocksShown).map(({ meal, index }) => <CoachComposedCard
    key={`${meal.anchorProtein ?? meal.wish}-${meal.sourceIndex ?? index}`} meal={meal} tz={tz} provenance={reply?.provenance}
    messageId={meal.sourceMessageId} cardIndex={meal.sourceIndex ?? index} slate={composed} slateId={reply?.id ?? undefined}
    onAction={(a) => onAction(a, index, reply?.id ?? null)} />)}</>;
}
