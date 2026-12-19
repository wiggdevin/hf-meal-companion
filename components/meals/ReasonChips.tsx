import Tag from "@/components/ui/Tag";
import { REASON_CHIP_COPY, shownReasonChips } from "@/lib/meals/reason-chips";

export default function ReasonChips({ reasons, size = "sm", className = "" }: {
  reasons?: readonly unknown[] | null; size?: "sm" | "md"; className?: string;
}) {
  const chips = shownReasonChips(reasons);
  if (!chips.length) return null;
  return <span data-reason-chips="" className={`inline-flex min-w-0 flex-wrap items-center gap-1 ${className}`.trim()}>
    {chips.map((c) => <Tag key={c} tone="sage" size={size}>{REASON_CHIP_COPY[c]}</Tag>)}
  </span>;
}
