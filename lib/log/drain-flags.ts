import { assertCurrent, type AccountHandle } from "@/lib/device/account";
import { cardFor, findCard, placeCard } from "@/lib/log/card-find";
import { flagName } from "@/lib/log-commit-settle";
import { loadStore } from "@/lib/store";

/** Add server policy flags returned by `/api/sync/ops` without clearing existing card flags. */
export function markDrainedFlags(
  h: AccountHandle, entryId: string, date: unknown, flagged: readonly { message: string }[] | undefined,
): void {
  if (!Array.isArray(flagged) || flagged.length === 0) return;
  assertCurrent(h);
  const days = loadStore().days;
  const found = typeof date === "string" ? cardFor(days, entryId, date) : findCard(days, entryId);
  if (!found) return;
  const flags = [...new Set([...(found.card.flags ?? []), ...flagged.map((f) => flagName(f.message))])];
  if (flags.length !== (found.card.flags ?? []).length) placeCard(found, found.date, { flags });
}
