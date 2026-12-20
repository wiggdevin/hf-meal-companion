import type { NextActionCandidate } from "@/lib/coach/next-action";
import type { NextActionChipBlockV1 } from "@/lib/coach/ui-blocks";

export const hydrateNextActionChip = (id: string, candidate: NextActionCandidate): NextActionChipBlockV1 =>
  ({ kind: "next_action_chip", v: 1, id, action: candidate.kind, label: candidate.label });
