/** Map commit results to UI keep/message verdicts (off-plan foods are kept and marked, never refused). */
import { flagName } from "@/lib/log-commit-settle";
import type { CommitResult } from "@/lib/log-commit-client";

export type CommitOutcome = { keep: boolean; message: string | null };
export type SaveResult = { ok: true } | { ok: false; message: string };

const STATUS_OUTCOMES: Record<string, CommitOutcome> = {
  queued: { keep: true, message: null },
  unqueued: { keep: true, message: "Logged. It will catch up when you are back online." },
  unsettled: { keep: true, message: "Still saving. It will settle on the next sync." },
  discarded: { keep: false, message: "Removed. That one is not in your log." },
  owned_elsewhere: { keep: false, message: "Another tab is saving this. It will show after sync." },
  refused: { keep: false, message: "The server would not take that one. Try again." },
  accepted: { keep: true, message: "Logged. The details will catch up in a moment." },
  conflict: { keep: true, message: "Logged. Another device had already changed this one." },
  invalid: { keep: false, message: "That food could not be logged as sent." },
};

export function outcomeFor(result: CommitResult): CommitOutcome {
  if (result.status !== "ok") return STATUS_OUTCOMES[result.status] ?? { keep: false, message: "Could not log that. Try again." };
  const flagged = result.flagged ?? [];
  if (flagged.length === 0) return { keep: true, message: null };
  const labels = (prefix: string) => [...new Set(flagged.filter((f) => f.message.startsWith(prefix)).map((f) => flagName(f.message)))];
  const [blocked, unverified] = [labels("blocked:"), labels("unverified:")];
  const parts: string[] = [];
  if (blocked.length > 0) parts.push(`marked off-plan for your rules: ${blocked.join(", ")}`);
  if (unverified.length > 0) parts.push(`needs a label check for ${unverified.join(", ")}`);
  return { keep: true, message: `Logged, and ${parts.join("; ")}.` };
}

export function savedFrom(result: CommitResult): SaveResult {
  const outcome = outcomeFor(result);
  if (outcome.keep) return { ok: true };
  if (result.status === "stale_revision") return { ok: false, message: "That food was updated. Log it from search." };
  return { ok: false, message: outcome.message ?? "That did not save. Try again." };
}
