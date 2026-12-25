import { useMemo } from "react";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import GenUi from "@/components/genui/GenUi";
import type { UiNode } from "@/lib/coach/ui-blocks";
import { specFromUiNode } from "@/lib/genui/from-ui-block";

/** A stored `ui` block, drawn as generated UI. */
export default function UiTree({ root, ctx }: { root: UiNode; ctx: CoachBlockContext }) {
  const spec = useMemo(() => specFromUiNode(root), [root]);
  return <GenUi spec={spec} live={ctx.isLatestAssistant} 
    onAction={(action) => action.name === "say" ? ctx.sendText(action.params.text) : undefined} />;
}
