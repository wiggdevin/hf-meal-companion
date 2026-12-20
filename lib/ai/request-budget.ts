/** Per-request Jev call budget via AsyncLocalStorage (retries sharing a key cost no extra slot). */
import { AsyncLocalStorage } from "node:async_hooks";

const MAX_LOGICAL_CALLS = 3;
const EXEMPT_PURPOSES = new Set(["food_facets"]);
const requestBudget = new AsyncLocalStorage<{ logicalCalls: Set<string> }>();
export const withJevBudget = <T>(fn: () => T): T =>
  requestBudget.run({ logicalCalls: new Set() }, fn);
export function claimJevCall(purpose: string, logicalCallKey: string): boolean {
  if (EXEMPT_PURPOSES.has(purpose)) return true;
  const budget = requestBudget.getStore();
  if (!budget || budget.logicalCalls.has(logicalCallKey)) return true;
  if (budget.logicalCalls.size >= MAX_LOGICAL_CALLS) return false;
  budget.logicalCalls.add(logicalCallKey);
  return true;
}
