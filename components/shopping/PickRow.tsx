"use client";
import { Check, Plus } from "lucide-react";
import Button from "@/components/ui/Button";
import RuleMark from "@/components/ui/RuleMark";
import { PICK_SOURCE_LABEL, type PickItem } from "@/lib/shopping/pick-sources";

const DOT: Record<string, string> = {
  protein: "bg-[var(--color-gauge-protein)]", carb: "bg-[var(--color-gauge-carbs)]", fat: "bg-[var(--color-gauge-fat)]",
};

/** One add/remove row in PickList with role dot, source, rule mark, and 44 px toggle button. */
export default function PickRow({ item, last, busy, onToggle }: {
  item: PickItem; last: boolean; busy: boolean; onToggle: (item: PickItem) => void;
}) {
  const blocked = item.ruleMark?.verdict === "blocked";
  const label = item.onList ? `Take ${item.name} off the list` : `Add ${item.name} to list`;
  return (
    <div className={`flex min-w-0 items-center gap-3 px-2.5 py-2.5 ${last ? "" : "border-b border-hairline"}`} data-pick-row={item.key}>
      <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${item.role ? DOT[item.role] : "border border-hairline"}`} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-body font-medium">{item.name}</span>
        <span className="truncate text-tiny font-normal text-muted">{PICK_SOURCE_LABEL[item.source]}{item.onList ? " · On list" : ""}</span>
        <RuleMark mark={item.ruleMark} className="flex-wrap" />
      </span>
      {!blocked && <Button variant={item.onList ? "primary" : "secondary"} shape="circle" className="shrink-0"
        aria-pressed={item.onList} aria-label={label} disabled={!busy && item.onList && !item.removable}
        // Not `disabled` while it saves: that drops the keyboard's place, and the list already ignores a second press.
        aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={() => onToggle(item)}>
        {item.onList ? <Check size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
      </Button>}
    </div>
  );
}
