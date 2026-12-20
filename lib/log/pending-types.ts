/** Durable pending-log-entry shape and retry bounds (re-exported by `./pending.ts`). */
import type { LogCommitRequest } from "@/lib/log/contract";
import type { LoggedFood } from "@/lib/types";

export const MAX_ATTEMPTS = 20;
export const FREE_ATTEMPTS = 5;
export const BACKOFF_MS = 60_000;
export const MAX_UNCONFIRMED = 50;

export type PendingState = "in_flight" | "needs_reconcile" | "stale" | "deleted";

export type PendingLogEntry = {
  entryId: string; confirmed: boolean; request?: LogCommitRequest; card?: LoggedFood;
  localDate?: string; baseRev?: number; userId: string | null; durable?: boolean;
  state: PendingState; expectRev?: number; attempts: number; markedAt: string; nextAttemptAt: number;
};
