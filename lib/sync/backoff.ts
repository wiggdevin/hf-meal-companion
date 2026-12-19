/** Exponential outbox retry delay (1 s → 60 s cap) with equal jitter. */
import { equalJitter, type RandomSource } from "@/lib/jitter";

const FIRST_RETRY_MS = 1_000;
export const MAX_RETRY_MS = 60_000;

export const plannedBackoffMs = (attempts: number): number =>
  Math.min(FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1), MAX_RETRY_MS);

export const backoffMs = (attempts: number, random: RandomSource = Math.random): number =>
  equalJitter(plannedBackoffMs(attempts), random);
