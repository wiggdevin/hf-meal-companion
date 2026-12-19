import Tag from "@/components/ui/Tag";
import { RULE_MARK_LABEL, ruleMarkReason } from "@/lib/rule-mark";
import type { RuleMark as RuleMarkValue } from "@/lib/types";
export { RULE_MARK_LABEL };

export default function RuleMark({ mark, variant = "line", className = "" }: {
  mark: RuleMarkValue | null | undefined; variant?: "line" | "tag"; className?: string;
}) {
  if (!mark) return null;
  const reason = ruleMarkReason(mark), tone = mark.verdict === "blocked" ? "red" : "yellow", label = RULE_MARK_LABEL[mark.verdict];
  return variant === "tag"
    ? <Tag tone={tone} title={reason} className={className} data-rule-mark={mark.verdict}>
      {label}<span className="sr-only">: {reason}</span></Tag>
    : <span className={`flex min-w-0 items-start gap-2 ${className}`.trim()} data-rule-mark={mark.verdict}>
      <Tag tone={tone}>{label}</Tag><span className="min-w-0 break-words text-caption text-muted">{reason}</span></span>;
}
