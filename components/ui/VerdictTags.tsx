import { flagWords } from "@/lib/policy/reason-words";
import Tag from "@/components/ui/Tag";

export type Verdict = { offPlan: string[]; unverified?: boolean };
/** Lines are known by name, so a name keeps the strictest verdict any pick of it had. */
export const addVerdict = (all: Record<string, Verdict>, name: string, { offPlan, unverified }: Verdict): Record<string, Verdict> => ({
  ...all, [name]: { offPlan: [...new Set([...(all[name]?.offPlan ?? []), ...offPlan])], unverified: !!all[name]?.unverified || !!unverified },
});

/** The food-rule verdict of a search result or a picked food, shown the same way everywhere. */
export default function VerdictTags({ offPlan = [], unverified }: { offPlan?: string[]; unverified?: boolean }) {
  return <>
    {offPlan.length > 0 && <span className="inline-flex h-5 shrink-0 items-center rounded-full bg-red-wash px-1.5 text-tiny font-medium leading-none text-red-ink">off-plan: {flagWords(offPlan)}</span>}
    {unverified && <Tag>Not verified</Tag>}
  </>;
}
