import { flagWords } from "@/lib/policy/reason-words";
import Tag from "@/components/ui/Tag";

/** The food-rule verdict of a search result or a picked food, shown the same way everywhere. */
export default function VerdictTags({ offPlan = [], unverified }: { offPlan?: string[]; unverified?: boolean }) {
  return <>
    {offPlan.length > 0 && <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-red-wash px-1.5 text-tiny font-medium leading-none text-red-ink">off-plan: {flagWords(offPlan)}</span>}
    {unverified && <Tag>Not verified</Tag>}
  </>;
}
