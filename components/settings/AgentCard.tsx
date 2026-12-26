import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { companions } from "@/components/dash/companions";
import CompanionFace from "@/components/dash/DashFace";
import { useAppearance } from "@/components/dash/use-appearance";
import type { Goal } from "@/lib/types";
import { GOAL_JOB } from "./goal-copy";

/** Who helps you and with what, at the top of Settings. The whole card opens the agent's own page. */
export default function AgentCard({ goal }: { goal: Goal | null | undefined }) {
  const { skin } = useAppearance();
  return <Link href="/settings/agent" aria-label={`Your agent, ${companions[skin].name}`} className="shell tap block no-underline">
    <span className="surface card-ink matte flex items-center gap-4 p-4">
      <CompanionFace size={56} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-display text-title text-charcoal">{companions[skin].name}</span>
        <span className="text-caption text-muted">{goal ? `Your agent. Helps you ${GOAL_JOB[goal]}.` : "Your agent. Give it a goal."}</span>
      </span>
      <ChevronRight size={20} className="shrink-0 text-primary" aria-hidden="true" />
    </span>
  </Link>;
}
