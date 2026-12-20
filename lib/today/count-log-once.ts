/** Replaces a logged slot with an empty eaten shell so log + plan never count twice. */
import { EATEN_LOGGED_NAME, isLoggedShell } from "@/lib/plan/eaten-estimate";
import type { SlotOverride } from "@/lib/types";

export type CountLogOutcome = "counted" | "already-eaten" | "stale" | "plan-kept" | "eaten-unsaved";
export const COUNT_LOG_FAILURE = "Logged, but the meal card did not update. Don’t tick it eaten: the log already counts it.";
export type CountLogSlot = { eaten: boolean; before?: SlotOverride; baseMealId: string | null };
export type CountLogWrites = {
  isCurrent: () => boolean;
  saveOverride: (override: SlotOverride) => Promise<unknown>;
  saveEaten: (at: string) => Promise<unknown>;
};

export const loggedShell = ({ before, baseMealId }: CountLogSlot): SlotOverride => ({
  baseMealId: baseMealId ?? before?.baseMealId ?? null, title: EATEN_LOGGED_NAME, components: [],
  ...(before?.time ? { time: before.time } : {}), ...(before?.added ? { added: true } : {}),
});

async function twice(writes: CountLogWrites, run: () => Promise<unknown>): Promise<"ok" | "failed" | "stale"> {
  for (let i = 0; i < 2; i += 1) {
    if (!writes.isCurrent()) return "stale";
    try { await run(); return "ok"; } catch { /* one retry */ }
  }
  return writes.isCurrent() ? "failed" : "stale";
}

export async function countLogOnce(
  slot: CountLogSlot, writes: CountLogWrites, now: () => string = () => new Date().toISOString(),
): Promise<CountLogOutcome> {
  if (slot.eaten && isLoggedShell(slot.before)) return "already-eaten";
  const shell = await twice(writes, () => writes.saveOverride(loggedShell(slot)));
  if (shell !== "ok") return shell === "stale" ? "stale" : "plan-kept";
  if (slot.eaten) return "counted";
  const eaten = await twice(writes, () => writes.saveEaten(now()));
  return eaten === "ok" ? "counted" : eaten === "stale" ? "stale" : "eaten-unsaved";
}
