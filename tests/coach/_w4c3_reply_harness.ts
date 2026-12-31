import { questionOnly } from "@/lib/coach/source";
import type { FoodHit } from "@/lib/coach/executors";
import type { EvidenceByName } from "@/lib/coach/policy";
import type { CoachAction } from "@/lib/coach/actions";
import { checkReplyLive, startReplyScan, type ReplyCheckPorts, type ReplyScanInput } from "@/lib/server/reply-check";
import { newModelState, type ModelEnv } from "@/lib/server/coach-turn/model-state";
import { modelReply } from "@/lib/server/coach-turn/reply";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import type { IntentRead } from "@/lib/server/coach-turn/intent";
import type { ConstraintProfile } from "@/lib/policy/constraints";

export const refId = (n: number | string) => `3f1b1a2c-0000-4000-8000-00000000000${n}`;
export const TURN_REQ = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000099", text: "dinner?" };
export const foodHit = (over: Partial<FoodHit> & { name: string }): FoodHit => ({
  foodRefId: refId(1), brand: null, kcalPer100g: 100, prefStatus: null, allergenTags: null, category: null, ...over,
});
export const allowedHit = (name: string, over: Partial<FoodHit> = {}) => foodHit({
  name, allergenTags: [], prefStatus: "eats", checkedAllergens: ["gluten", "dairy", "apple"], ...over,
});
export const evEntry = (over: Partial<EvidenceByName[string]> = {}): EvidenceByName[string] => ({
  foodRefId: refId(1), allergenTags: [], category: [], onEatsList: true, onAvoidList: false, ...over,
});
export type LiveCheckInput = Parameters<typeof checkReplyLive>[0]
  & Pick<ReplyScanInput, "userId" | "card" | "blockFoods" | "pendingActions" | "planReads" | "groundedLogged">;
export const liveCheck = (input: LiveCheckInput, ports: ReplyCheckPorts, budgetMs = 1_000) =>
  checkReplyLive(input, startReplyScan(input, ports, Date.now() + budgetMs));
export const scanNow = (input: ReplyScanInput, ports: ReplyCheckPorts, budgetMs = 1_000) =>
  startReplyScan(input, ports, Date.now() + budgetMs);
export const noRules = async () => null;
export const noAvoid = async () => false;
export type Writes = { rows: { table: string; row: unknown }[] };
export function fakeTurnDb(tables: Record<string, unknown[]>, writes: Writes) {
  const api = (table: string) => {
    const chain: Record<string, unknown> = {}, noop = () => chain;
    const push = (row: unknown) => { writes.rows.push({ table, row }); return chain; };
    const settle = () => ({ data: tables[table] ?? [], error: null });
    const one = async () => ({ data: (tables[table] ?? [])[0] ?? null, error: null });
    Object.assign(chain, { select: noop, eq: noop, neq: noop, lte: noop, in: noop, is: noop, gte: noop, gt: noop, lt: noop,
      order: noop, limit: noop, range: noop, delete: noop, insert: push, update: push, maybeSingle: one, single: one,
      then: (res: (v: ReturnType<typeof settle>) => unknown) => Promise.resolve(settle()).then(res) });
    return chain;
  };
  return { from: (t: string) => api(t), rpc: async () => ({ data: [], error: null }) } as never;
}
export const baseTurnPorts = {
  dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }), weekTotals: async () => [],
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  latestEstimate: async () => ({ status: "burn_in", tdeeKcal: null }),
  searchFoods: async () => [] as FoodHit[], getConstraints: async () => ({}), recentGut: async () => [], newDraftId: () => "draft-1",
};
export function lastAssistant(writes: Writes) {
  return writes.rows.filter((w) => w.table === "coach_messages").at(-1)!.row as {
    content: string;
    tool_calls: { blocks: { kind: string }[]; composed: unknown[];
      actions: { kind: string; names?: string[] }[]; suggestions: { name: string }[] };
  };
}
export async function runModelReply(opts: {
  userId?: string; reqText: string; profile: ConstraintProfile;
  step: { kind: "final"; text: string; suggestions?: { name: string; foodRefId?: string }[]; actions?: unknown[] };
  evidence: EvidenceByName; actions?: CoachAction[]; logPolicyNotices?: string[];
  scan: ReturnType<typeof startReplyScan>;
}) {
  const state = newModelState([], 0);
  Object.assign(state, { step: opts.step, evidence: opts.evidence, replyScan: { text: opts.step.text, scan: opts.scan },
    ...(opts.actions ? { actions: opts.actions } : {}),
    ...(opts.logPolicyNotices ? { logPolicyNotices: opts.logPolicyNotices } : {}) });
  const turn = { req: { text: opts.reqText }, question: questionOnly(opts.reqText), newId: () => refId(1), userId: opts.userId ?? "u1", client: {},
    replyDeadlineAt: Date.now() + 1000, clock: { date: "2026-11-15", now: "2026-11-15T12:00:00Z", tz: "UTC" },
  } as unknown as OpenTurn;
  const kit = { profile: opts.profile, profileInstances: [], foodEvidence: opts.evidence,
    logEntryExists: async () => true, turnAbort: new AbortController() } as unknown as TurnKit;
  return modelReply(turn, kit, { context: null } as ModelEnv, state,
    { history: { summary: null }, intentMs: 0, intentResult: null } as IntentRead);
}
