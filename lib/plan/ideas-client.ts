"use client";
/** Posts a Plan-sheet chip request to /api/plan/ideas with client timing marks. */
import type { AccountHandle } from "@/lib/device/account";
import { noteRulesAnswer } from "@/lib/foods/rules-epoch";
import type { PlanChip, PlanIdeasRequest, PlanIdeasResponse } from "@/lib/plan/chips";
import { InspireError, postPlanJson } from "@/lib/plan/inspire-client";
import { beginRun, mark, markMs, measure, type TimingPath, type TimingRun } from "@/lib/timing";

export class PlanIdeasError extends Error {
  constructor(message: string, readonly retryable: boolean) { super(message); }
}
const chipPath = (chip: PlanChip): TimingPath => `plan-chip:${chip}`;
export type ChipRun = { run: TimingRun; done: (serverMs?: number) => void };

export function startChipRun(chip: PlanChip): ChipRun {
  const path = chipPath(chip);
  const run = beginRun(path);
  mark(path, "sent", run);
  return { run, done: (serverMs) => { if (serverMs !== undefined) markMs(path, "server", serverMs, run); measure(path, run); } };
}

export async function requestPlanIdeas(h: AccountHandle, body: PlanIdeasRequest, timing?: ChipRun): Promise<PlanIdeasResponse> {
  let result: { res: Response; json: unknown };
  try {
    result = await postPlanJson(h, "/api/plan/ideas", body, "ideas");
  } catch (error) {
    timing?.done();
    if (error instanceof InspireError) throw new PlanIdeasError(error.message, true);
    throw error;
  }
  const { res, json } = result;
  const data = json as (PlanIdeasResponse & { message?: string }) | null;
  if (!res.ok || !data || !Array.isArray(data.cards)) {
    timing?.done();
    throw new PlanIdeasError(data?.message ?? "Couldn’t find meal ideas. Try again.", res.status === 0 || res.status >= 500 || res.status === 429);
  }
  noteRulesAnswer(data.rules, h.userId);
  if (timing) mark(chipPath(body.chip), "card-visible", timing.run);
  return data;
}
