/** Per-tab watermarks that revoke cached eligible sets, recipe verdicts, and offline barcode verdicts. */
import { parseRulesToken } from "@/lib/foods/world/freshness";

// Kept equal to lib/sync/client.ts SYNCED_EVENT to avoid a cycle with lib/store.ts.
export const SYNCED_EVENT = "meal-companion:synced";
export const RECIPE_SELECTIONS_EVENT = "recipe-plan-accepted";

type Token = Readonly<{ rulesVersion: number; evidenceVersion: number }>;
type StatusRows = Readonly<Record<string, { status?: unknown } | undefined>>;

let epoch = Date.now(), verdictEpoch = Date.now(), membershipEpoch = Date.now(), lastAccount: string | null = null;
const knownRevisions = new Map<string, number>(), lateUnder = new Map<string, number>(), knownSignatures = new Map<string, string>();
const newestTokens = new Map<string, Token>(), listeners = new Set<() => void>();

export const foodRulesEpoch = () => epoch;
export const recipeVerdictEpoch = () => verdictEpoch;
export const foodMembershipEpoch = () => membershipEpoch;
export const onFoodRulesChanged = (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); };

function bump(): void {
  epoch += 1;
  for (const listener of listeners) { try { listener(); } catch { /* ignore listener errors */ } }
  globalThis.dispatchEvent?.(new Event(SYNCED_EVENT));
  globalThis.dispatchEvent?.(new Event(RECIPE_SELECTIONS_EVENT));
}
const noteAccount = (account: string | undefined) => {
  if (account === undefined) return;
  if (lastAccount !== null && lastAccount !== account) bump();
  lastAccount = account;
};

export function noteRulesToken(token: Token, account: string): void {
  const known = newestTokens.get(account);
  if (known && token.rulesVersion <= known.rulesVersion && token.evidenceVersion <= known.evidenceVersion) return;
  newestTokens.set(account, { rulesVersion: Math.max(token.rulesVersion, known?.rulesVersion ?? 0), evidenceVersion: Math.max(token.evidenceVersion, known?.evidenceVersion ?? 0) });
  verdictEpoch += 1;
  globalThis.dispatchEvent?.(new Event(RECIPE_SELECTIONS_EVENT));
}
export const noteRulesAnswer = (raw: unknown, account: string) => { const token = parseRulesToken(raw); if (token) noteRulesToken(token, account); };
export const isNewestRulesToken = (token: Token, account: string) => {
  const known = newestTokens.get(account);
  return known !== undefined && token.rulesVersion === known.rulesVersion && token.evidenceVersion === known.evidenceVersion;
};
export function noteFoodRulesChanged(revision?: number, account?: string): void {
  noteAccount(account); bump();
  if (revision === undefined || !Number.isFinite(revision)) return;
  const key = account ?? "";
  knownRevisions.set(key, Math.max(revision, knownRevisions.get(key) ?? revision));
}
export function noteRulesRevision(revision: number, account?: string): boolean {
  if (!Number.isFinite(revision)) return false;
  noteAccount(account);
  const key = account ?? "", known = knownRevisions.get(key);
  if (known === undefined || revision > known) knownRevisions.set(key, revision);
  if (known === undefined || revision === known) return true;
  const late = revision < known;
  if (late && lateUnder.get(key) === known) return false;
  if (late) lateUnder.set(key, known);
  bump();
  return !late;
}
export function noteRulesSignature(source: string, signature: string, account?: string): void {
  noteAccount(account);
  const key = `${account ?? ""}\u0000${source}`, known = knownSignatures.get(key);
  knownSignatures.set(key, signature);
  if (known !== signature) bump();
}
export const noteDietFlagsChanged = (account: string | null) => queueMicrotask(() => noteFoodRulesChanged(undefined, account ?? undefined));
export function noteFoodStatuses(before: StatusRows, after: StatusRows): void {
  if (before === after) return;
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[id]?.status !== after[id]?.status) { membershipEpoch += 1; return; }
  }
}
export function resetFoodRulesMemoryForTests(): void {
  knownRevisions.clear(); lateUnder.clear(); knownSignatures.clear(); lastAccount = null; newestTokens.clear();
}
