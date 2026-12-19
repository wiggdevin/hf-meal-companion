import type { AccountHandle } from "@/lib/device/account";
import { pullChanges } from "@/lib/sync/client";
import { enqueue } from "@/lib/sync/outbox";
import type { ChangeRow, OpResult, SyncOp } from "@/lib/sync/types";
import { jsonRes } from "./_fixtures";

export const FRESH_SETTINGS = {
  rev: 4, water_goal_cups: 8, water_goal_cups_training: 8,
  water_goal_cups_rest: 7, training_kcal: 2400, protein_g: 110,
};
export type ServerRow = Record<string, unknown>;
export type CasServer = { row: () => ServerRow | null; apply: (ops: SyncOp[]) => OpResult[]; moveTo: (row: ServerRow) => void };
const bodyOps = (init?: RequestInit) => (JSON.parse(String(init?.body)) as { ops: SyncOp[] }).ops;

export function casServer(initial: ServerRow | null = null): CasServer {
  let serverRow: ServerRow | null = initial === null ? null : { ...initial };
  let seq = 100;
  const applied = new Set<string>();
  return {
    row: () => serverRow,
    moveTo: (row) => { serverRow = { ...row }; },
    apply: (ops) => ops.map((op) => {
      if (applied.has(op.op_id)) return { op_id: op.op_id, status: "duplicate" };
      const rev = Number(serverRow?.rev ?? 0);
      const conflict = op.kind === "create" ? serverRow !== null : serverRow === null || (op.base_rev ?? 0) !== rev;
      if (conflict) return { op_id: op.op_id, status: "conflict", entity: "user_settings", current_rev: rev, current: serverRow ?? {} };
      seq += 1;
      applied.add(op.op_id);
      serverRow = { ...(serverRow ?? {}), ...op.payload, rev: rev + 1 };
      return { op_id: op.op_id, status: "applied", rev: rev + 1, seq };
    }),
  };
}

export const settingsChange = (current: ServerRow, rev = Number(current.rev ?? 4)): ChangeRow => ({
  seq: 1, entity: "user_settings", entity_key: "settings", rev, op: "update", at: "2026-09-12T18:00:00.000Z", current,
});

export function serverFetch(server: CasServer, over: { results?: (ops: SyncOp[]) => OpResult[] } = {}) {
  return (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/sync/changes")) {
      const since = Number(new URL(String(url), "https://app.test").searchParams.get("since") ?? 0);
      const row = server.row();
      return jsonRes({ changes: row === null || since >= 1 ? [] : [settingsChange(row)], next_cursor: 1, has_more: false });
    }
    const ops = bodyOps(init);
    return jsonRes({ results: over.results ? over.results(ops) : server.apply(ops), server_time: "2026-09-12T18:00:05.000Z" });
  }) as unknown as typeof fetch;
}

export function gatedServerFetch(server: CasServer) {
  let release!: () => void;
  let arrived!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const reached = new Promise<void>((r) => { arrived = r; });
  const base = serverFetch(server);
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith("/api/sync/ops")) return base(url, init);
    const results = server.apply(bodyOps(init));
    arrived();
    await gate;
    return jsonRes({ results, server_time: "2026-09-12T18:00:05.000Z" });
  }) as unknown as typeof fetch;
  return { fetchFn, reached, release };
}

export function applyThenDropFetch(server: CasServer): typeof fetch {
  const base = serverFetch(server);
  return (async (url: string, init?: RequestInit) => {
    if (!String(url).startsWith("/api/sync/ops")) return base(url, init);
    server.apply(bodyOps(init));
    throw new TypeError("network error after the write landed");
  }) as unknown as typeof fetch;
}

export const settingsPage = (row: ServerRow) => async () =>
  jsonRes({ changes: [settingsChange(row, 4)], next_cursor: 1, has_more: false });

export async function seededServer(h: AccountHandle, initial: ServerRow | null = FRESH_SETTINGS) {
  const server = casServer(initial);
  const fetchFn = serverFetch(server);
  await pullChanges(h, 0, { fetchFn });
  return { server, fetchFn };
}

export const enqueueLegacy = (
  h: AccountHandle, payload: ServerRow,
  opts: { kind?: "update" | "create"; base_rev?: number | null; ts?: string } = {},
) => enqueue(h, {
  op_id: crypto.randomUUID(), entity: "user_settings", entity_id: "settings", kind: opts.kind ?? "update",
  base_rev: opts.base_rev === undefined ? 4 : opts.base_rev, client_ts: opts.ts ?? "2026-09-12T17:00:00.000Z", payload,
});
