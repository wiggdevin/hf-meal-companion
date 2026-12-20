import { stampLogOccasionsSafely } from "@/lib/server/log-occasion";
import { applyLabelFoodOp, isLabelFoodOp, withLogEntryFlags } from "@/lib/server/sync-log-ops";
import { recomputeDerivedTarget } from "@/lib/server/target-recompute";
import { OpsRequestSchema, type OpResult, type OpsResponse, type SyncOp } from "@/lib/sync/types";
import { requireUser, readJson, enforceRateLimit, route } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["sfo1"];
const BODY_LIMIT_BYTES = 1_048_576;
type Client = Awaited<ReturnType<typeof requireUser>>["client"];
class RpcError extends Error { constructor(message: string, readonly code: string | undefined) { super(message); } }
function errorResult(o: SyncOp, message: string, retryable = false): OpResult {
  console.error(`sync: op ${o.op_id} (${o.entity} ${o.kind}) failed: ${message}`);
  return retryable ? { op_id: o.op_id, status: "error", message, retryable: true } : { op_id: o.op_id, status: "error", message };
}
const isRetryableRpcCode = (code: string | undefined) =>
  !code || /^(08|40|53|57)/.test(code) || code === "55P03" || /^PGRST00[0-3]$/.test(code);
function asOpResult(data: unknown, o: SyncOp): OpResult {
  const row = data as Record<string, unknown> | null;
  if (row && typeof row === "object" && typeof row.op_id === "string" && typeof row.status === "string") {
    return row as unknown as OpResult;
  }
  return errorResult(o, "malformed rpc result");
}
/** Update the existing per-day gut_log row (restoring if deleted) when a deterministic create hits 23505. */
async function applyGutByDay(client: Client, userId: string, op: SyncOp): Promise<OpResult> {
  const { data: row, error } = await client.from("gut_log").select("id, rev, deleted_at")
    .eq("user_id", userId).eq("local_date", String(op.payload.local_date)).maybeSingle();
  if (error) throw new RpcError(error.message, error.code);
  if (!row) return errorResult(op, "gut check-in day row not found");
  let rev = row.rev as number;
  const apply = async (next: SyncOp): Promise<OpResult> => {
    const { data, error: rpcError } = await client.rpc("apply_sync_op", { p_user_id: userId, p_op: next });
    if (rpcError) throw new RpcError(rpcError.message, rpcError.code);
    return asOpResult(data, next);
  };
  if (row.deleted_at) {
    const restored = await apply({
      op_id: crypto.randomUUID(), entity: "gut_log", entity_id: row.id,
      kind: "restore", base_rev: rev, payload: {}, client_ts: op.client_ts,
    });
    if (restored.status !== "applied") return { ...restored, op_id: op.op_id } as OpResult;
    rev = restored.rev;
  }
  return apply({ ...op, entity_id: row.id, kind: "update", base_rev: rev, payload: { ...op.payload, id: row.id } });
}
async function applyOp(client: Client, userId: string, op: SyncOp): Promise<OpResult> {
  if (op.entity !== "food_membership") {
    if (isLabelFoodOp(op)) return applyLabelFoodOp(client, userId, op);
    const { data, error } = await client.rpc("apply_sync_op", { p_user_id: userId, p_op: op });
    if (error?.code === "23505" && op.entity === "gut_log" && op.kind === "create") return applyGutByDay(client, userId, op);
    if (error) throw new RpcError(error.message, error.code);
    return withLogEntryFlags(client, userId, op, asOpResult(data, op));
  }
  const { name_norm: nameNorm, status, note, rev } = op.payload;
  const badStatus = (v: unknown) => v !== null && v !== "eats" && v !== "avoid";
  if (typeof nameNorm !== "string" || badStatus(status) || (note !== null && typeof note !== "string")
    || typeof rev !== "number" || !Number.isSafeInteger(rev) || rev < 0) {
    return errorResult(op, "malformed food membership payload");
  }
  const { data, error } = await client.rpc("set_food_membership", {
    p_user: userId, p_name_norm: nameNorm, p_status: status, p_note: note, p_rev: rev, p_op_id: op.op_id,
  });
  if (error) throw new RpcError(error.message, error.code);
  const row = data as { rev?: unknown; status?: unknown } | null;
  if (typeof row?.rev !== "number" || !Number.isSafeInteger(row.rev) || badStatus(row.status)) {
    return errorResult(op, "malformed food membership result");
  }
  if (row.rev < rev || row.status !== status) {
    return {
      op_id: op.op_id, status: "rejected", user_id: userId, name_norm: nameNorm,
      current_status: row.status, current_rev: row.rev,
    } as unknown as OpResult;
  }
  return { op_id: op.op_id, status: "applied", rev: row.rev, seq: 0 };
}
/** POST /api/sync/ops — applies a batch sequentially; per-op failures never drop sibling results. */
export async function POST(req: Request): Promise<Response> {
  return route(async () => {
    const { userId, client } = await requireUser(req);
    await enforceRateLimit(`sync:ops:${userId}`, 60, 60);
    const body = await readJson(req, OpsRequestSchema, BODY_LIMIT_BYTES);
    const results: OpResult[] = [];
    const loggedEntries: string[] = [];
    let settingsTouched = false;
    for (const op of body.ops) {
      const { user_id: owner, ...wire } = op;
      if (owner === undefined) { results.push(errorResult(wire, "account_unbound")); continue; }
      if (owner !== userId) { results.push(errorResult(wire, "account_mismatch")); continue; }
      try {
        const result = await applyOp(client, userId, wire);
        results.push(result);
        if (wire.entity === "user_settings") settingsTouched = true;
        if (wire.entity === "log_entries" && result.status === "applied" && !isLabelFoodOp(wire)) {
          loggedEntries.push(wire.entity_id);
        }
      } catch (e) {
        if (wire.entity === "user_settings") settingsTouched = true;
        results.push(errorResult(wire, e instanceof Error ? e.message : "unknown",
          e instanceof RpcError && isRetryableRpcCode(e.code)));
      }
    }
    if (settingsTouched) {
      try {
        const outcome = await recomputeDerivedTarget(client, userId, {
          clientDay: body.local_date ?? null, requestZone: body.time_zone ?? null,
        });
        if (outcome.status === "unsettled") console.warn(`sync: target recompute for ${userId} unsettled after ${outcome.rounds} rounds`);
      } catch (e) {
        console.error(`sync: target recompute for ${userId} failed: ${e instanceof Error ? e.message : "unknown"}`);
      }
    }
    if (loggedEntries.length) await stampLogOccasionsSafely(client, userId, { ids: loggedEntries });
    const build = process.env.VERCEL_GIT_COMMIT_SHA;
    const payload: OpsResponse = {
      results, server_time: new Date().toISOString(), ...(build ? { server_build: build } : {}),
    };
    return payload;
  });
}
