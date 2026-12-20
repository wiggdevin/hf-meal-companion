// Console-only owner-confirmed recovery tool for ownerless ops held in the legacy `smc` outbox.
import { assertCurrent, currentAccountOrNull, type AccountHandle } from "./account";
import { legacyOpRecoveredBy, openLegacy, RECOVERED_PREFIX } from "./legacy-adoption";
import { OUTBOX_STORE } from "@/lib/sync/idb";
import { encodeKey } from "@/lib/sync/keys";
import { enqueue } from "@/lib/sync/outbox";
import { SyncOpSchema, type SyncOp } from "@/lib/sync/types";

export const RECOVER_CONFIRM = "these held changes are mine";
type Raw = Record<string, unknown>;
type HeldOpSummary = { op_id: string; entity: string; entity_id: string; kind: string; client_ts: string | null; recoveredInto: string | null; valid: boolean };
type RecoveryResult = { dryRun: boolean; recovered: string[]; skipped: { op_id: string; reason: "not_held" | "already_recovered" | "malformed" }[] };

function toSyncOp(raw: Raw): SyncOp | null {
  const { op_id, entity, entity_id, kind, base_rev, payload, client_ts } = raw;
  const parsed = SyncOpSchema.safeParse({ op_id, entity, entity_id, kind, base_rev: base_rev ?? null, payload, client_ts });
  if (!parsed.success) return null;
  const { user_id: _owner, ...op } = parsed.data;
  void _owner;
  if (op.kind === "create" || op.kind === "update") {
    try { if (encodeKey(op.entity, op.payload) !== op.entity_id) return null; } catch { return null; }
  }
  return op;
}

async function readHeldOps(): Promise<Raw[] | "unknown"> {
  const db = await openLegacy();
  if (db === "unknown") return "unknown";
  if (db === null) return [];
  try { return db.objectStoreNames.contains(OUTBOX_STORE) ? ((await db.getAll(OUTBOX_STORE)) as Raw[]) : []; }
  finally { db.close(); }
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const summary = (raw: Raw): HeldOpSummary => ({
  op_id: str(raw.op_id), entity: str(raw.entity), entity_id: str(raw.entity_id), kind: str(raw.kind),
  client_ts: typeof raw.client_ts === "string" ? raw.client_ts : null,
  recoveredInto: typeof raw.op_id === "string" ? legacyOpRecoveredBy(raw.op_id) : null,
  valid: toSyncOp(raw) !== null,
});

export async function listHeldLegacyOps(): Promise<HeldOpSummary[] | "unknown"> {
  const ops = await readHeldOps();
  return ops === "unknown" ? ops : ops.map(summary);
}

/** Dry run unless `confirm === RECOVER_CONFIRM`. Marks owner in localStorage before enqueueing, in original seq order. */
export async function recoverHeldLegacyOps(h: AccountHandle, opIds: readonly string[], opts: { confirm?: string } = {}): Promise<RecoveryResult> {
  const dryRun = opts.confirm !== RECOVER_CONFIRM;
  const held = await readHeldOps();
  if (held === "unknown") throw new Error("This browser cannot list the held changes.");
  const byId = new Map(held.map((r) => [r.op_id, r] as const));
  const result: RecoveryResult = { dryRun, recovered: [], skipped: [] };
  const chosen: { opId: string; seq: number; op: SyncOp }[] = [];
  for (const opId of new Set(opIds)) {
    const raw = byId.get(opId);
    if (!raw) { result.skipped.push({ op_id: opId, reason: "not_held" }); continue; }
    const owner = legacyOpRecoveredBy(opId);
    if (owner !== null && owner !== h.userId) { result.skipped.push({ op_id: opId, reason: "already_recovered" }); continue; }
    const op = toSyncOp(raw);
    if (!op) { result.skipped.push({ op_id: opId, reason: "malformed" }); continue; }
    chosen.push({ opId, seq: typeof raw.seq === "number" ? raw.seq : Number.MAX_SAFE_INTEGER, op });
  }
  chosen.sort((a, b) => a.seq - b.seq);
  for (const { opId, op } of chosen) {
    if (!dryRun) {
      assertCurrent(h);
      localStorage.setItem(`${RECOVERED_PREFIX}${opId}`, h.userId); // mark first so failed mark never queues
      await enqueue(h, op);
    }
    result.recovered.push(opId);
  }
  return result;
}

export function installHeldChangesConsole(target: object = globalThis): void {
  Object.defineProperty(target, "smcHeldChanges", {
    configurable: true,
    value: {
      list: listHeldLegacyOps,
      recover: async (opIds: string[], confirm?: string) => {
        const h = currentAccountOrNull();
        if (!h) throw new Error("Sign in to the account these changes belong to first.");
        return recoverHeldLegacyOps(h, opIds, { confirm });
      },
    },
  });
}
