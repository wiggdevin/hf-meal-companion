/** Shared Day card data contract consumed by header, Calendar, and Overview faces. */
import type { useActionFeedback } from "@/components/ui/ActionFeedback";
import type { RebalancePanel } from "@/lib/rebalance/panel";
import type { NextMeal, WeekSummary } from "@/lib/today/board";
import type { OrbitBody, OrbitWater } from "@/lib/today/health-orbit";
import type { DayType, Macros, SlotId, Store } from "@/lib/types";

export type OverviewWhen = "today" | "past" | "future";
export type OverviewControl = ReturnType<ReturnType<typeof useActionFeedback>["controlPropsFor"]>;
export type OverviewData = {
  date: string; today: string; when: OverviewWhen; dayType?: DayType;
  targets: Macros | null; consumed: Macros; partial: boolean;
  water?: OrbitWater; onAddCup?: () => void; onSetCups?: (cups: number) => void;
  rebalance?: RebalancePanel; onOpenSlot?: (slot: SlotId) => void;
  next: NextMeal | null; planned: number;
  onMarkEaten?: (slot: NextMeal["slot"]) => void;
  markEatenControl?: (slot: NextMeal["slot"]) => OverviewControl;
  week?: WeekSummary; store?: Store; eligibleIds?: ReadonlySet<string>;
  onSelectDate?: (date: string) => void; body?: OrbitBody;
};
