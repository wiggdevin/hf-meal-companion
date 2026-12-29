/** In-memory stand-in for `apply_sync_op` and `sync_changes` (single server shared across devices). */
import type { ChangeRow, ChangesResponse, OpResult, OpsResponse, SyncOp } from "@/lib/sync/types";
type Row = Record<string, unknown>;
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
export class FakeSyncServer {
  private readonly rows = new Map<string, Row>();
  private readonly log: ChangeRow[] = [];
  private readonly seen = new Set<string>();
  private clock = 0;
  duringPush: (() => Promise<void>) | null = null;
  nextPush: "down" | "lost" | null = null; nextPull: "down" | null = null;
  readonly received: SyncOp[] = [];
  row = (entity: string, key: string): Row | undefined => this.rows.get(`${entity}:${key}`);
  seed(entity: SyncOp["entity"], key: string, row: Row): void {
    const stored = { ...row, rev: 1, updated_at: this.tick() };
    this.rows.set(`${entity}:${key}`, stored); this.append(entity, key, 1, "create", stored);
  }
  apply(op: SyncOp): OpResult {
    if (this.seen.has(op.op_id)) return { op_id: op.op_id, status: "duplicate" };
    const [id, cur] = [`${op.entity}:${op.entity_id}`, this.rows.get(`${op.entity}:${op.entity_id}`)];
    const conflict = (): OpResult =>
      ({ op_id: op.op_id, status: "conflict", entity: op.entity, current_rev: Number(cur!.rev), current: { ...cur } });
    // favorites_foods tap order (20270203090200): `tap_at` is the phone's tap time, `tapped_at` the stored one.
    const tap = op.entity === "favorites_foods" && typeof op.payload.tap_at === "string"
      ? Math.min(Date.parse(op.payload.tap_at), Date.now()) : null;
    const stored = cur?.tapped_at ? Date.parse(String(cur.tapped_at)) : null;
    const later = () => new Date(Math.max(tap!, stored ?? tap!)).toISOString();
    if (tap !== null && cur) {
      if (op.base_rev !== cur.rev && stored !== null && tap < stored) return { ...conflict(), stale_tap: true } as OpResult;
      if ((op.kind === "delete") === Boolean(cur.deleted_at)) cur.tapped_at = later();
    }
    let rev: number;
    if (op.kind === "create") { if (cur) return conflict(); rev = 1; } else {
      if (!cur) return { op_id: op.op_id, status: "gone" };
      if (cur.deleted_at && op.kind !== "restore") {
        return { op_id: op.op_id, status: "deleted", entity: op.entity, deleted_at: String(cur.deleted_at) };
      }
      if (op.kind === "restore" && !cur.deleted_at) {
        return { op_id: op.op_id, status: "applied", rev: Number(cur.rev), seq: this.lastSeq() };
      }
      if (op.base_rev === null || op.base_rev !== cur.rev) return conflict();
      rev = Number(cur.rev) + 1;
    }
    const at = this.tick();
    const after: Row = op.kind === "delete" ? { ...cur, deleted_at: at, rev, updated_at: at }
      : op.kind === "restore" ? { ...cur, deleted_at: null, rev, updated_at: at } : { ...(cur ?? {}), ...op.payload, rev, updated_at: at };
    if (op.entity === "favorites_foods") { delete after.tap_at; after.tapped_at = tap === null ? null : later(); }
    this.rows.set(id, after); this.seen.add(op.op_id);
    return { op_id: op.op_id, status: "applied", rev, seq: this.append(op.entity, op.entity_id, rev, op.kind,
      op.kind === "delete" ? null : after) };
  }
  changes(since: number, limit: number): ChangesResponse {
    const page = this.log.filter((c) => c.seq > since).slice(0, limit);
    const next = page.length ? page[page.length - 1].seq : since;
    return { changes: page, next_cursor: next, has_more: this.log.some((c) => c.seq > next) };
  }
  readonly fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === "/api/sync/changes") {
      const fault = this.nextPull; this.nextPull = null;
      return fault === "down" ? new Response("down", { status: 503 })
        : json(this.changes(Number(url.searchParams.get("since") ?? 0), Number(url.searchParams.get("limit") ?? 500)));
    }
    if (url.pathname !== "/api/sync/ops") return new Response("not found", { status: 404 });
    const body = JSON.parse(String(init?.body ?? "{}")) as { ops: SyncOp[] };
    const hook = this.duringPush; this.duringPush = null; await hook?.();
    const fault = this.nextPush; this.nextPush = null;
    if (fault === "down") return new Response("down", { status: 503 });
    this.received.push(...body.ops);
    const res: OpsResponse = { results: body.ops.map((op) => this.apply(op)), server_time: this.tick() };
    return fault === "lost" ? new Response("lost", { status: 503 }) : json(res);
  }) as typeof fetch;
  private append(entity: SyncOp["entity"], entity_key: string, rev: number, op: SyncOp["kind"], cur: Row | null): number {
    const seq = this.lastSeq() + 1;
    this.log.push({ seq, entity, entity_key, rev, op, at: this.tick(), current: cur === null ? null : { ...cur } });
    return seq;
  }
  private lastSeq = () => (this.log.length ? this.log[this.log.length - 1].seq : 0);
  private tick = () => new Date(this.clock = Math.max(this.clock + 1_000, Date.now())).toISOString();
}
