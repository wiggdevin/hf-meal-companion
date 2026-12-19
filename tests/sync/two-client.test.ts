// tests/sync/two-client.test.ts
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { mergeEntity, rebaseOp } from "@/lib/sync/merge";
import type { OpResult, SyncOp } from "@/lib/sync/types";
import { mustApplyOp, syncChanges } from "./_db";
import { entryOp, entryRow, waterOp } from "./_fixtures";

const [URL, KEY] = [process.env.SUPABASE_TEST_URL, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY];
const live = Boolean(URL && KEY);
let admin: SupabaseClient; let userId: string;
const apply = (op: SyncOp) => mustApplyOp(admin, userId, op);
const changes = (since: number, limit = 500) => syncChanges(admin, userId, since, limit);
const water = (over: Partial<SyncOp> = {}) => waterOp("2026-09-12", 1, { client_ts: new Date().toISOString(), ...over });

describe.skipIf(!live)("two clients and an MCP writer against a branch", () => {
  beforeAll(async () => {
    admin = createClient(URL!, KEY!, { auth: { persistSession: false } });
    const { data, error } = await admin.auth.admin.createUser(
      { email: `p0-sync-${crypto.randomUUID()}@example.test`, email_confirm: true },
    );
    if (error) throw new Error(error.message); userId = data.user!.id;
  });
  it("applies creates, stays idempotent on op_id, rejects stale updates, and answers gone for unknown ids", async () => {
    const id = crypto.randomUUID();
    expect(await apply(entryOp(id))).toMatchObject({ status: "applied", rev: 1, seq: 1 });
    const feed = await changes(0);
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ entity: "log_entries", entity_key: id, op: "create", rev: 1, current: { slot: "meal-1" } });
    const dup = entryOp(crypto.randomUUID()); await apply(dup);
    expect(await apply(dup)).toMatchObject({ status: "duplicate" });
    await apply(entryOp(id, { kind: "update", base_rev: 1, payload: entryRow(id, { slot: "meal-2" }) }));
    const stale = await apply(entryOp(id, { kind: "update", base_rev: 1, payload: entryRow(id, { slot: "meal-3" }) })) as
      Extract<OpResult, { status: "conflict" }>;
    expect(stale).toMatchObject({ status: "conflict", current_rev: 2, current: { slot: "meal-2" } });
    const unknown = crypto.randomUUID();
    expect(await apply(entryOp(unknown, { kind: "update", base_rev: 1, payload: entryRow(unknown) }))).toMatchObject({ status: "gone" });
  });
  it("merges water conflicts to larger cups, guards tombstones, replays offline batches, and pages cleanly", async () => {
    const before = (await changes(0)).at(-1)?.seq ?? 0;
    await apply(water({ kind: "create", base_rev: null }));
    await apply(water({ payload: { local_date: "2026-09-12", cups: 5 } }));
    const c = await apply(water({ payload: { local_date: "2026-09-12", cups: 3 } })) as Extract<OpResult, { status: "conflict" }>;
    const merged = mergeEntity("water_log", { local_date: "2026-09-12", cups: 3 },
      c.current as Record<string, unknown>, new Date().toISOString(), new Date(Date.now() - 1000).toISOString());
    expect([c.status, merged.cups]).toEqual(["conflict", 5]);
    expect(await apply(rebaseOp(water(), merged, c.current_rev))).toMatchObject({ status: "applied" });
    expect((await changes(before)).at(-1)!.current).toMatchObject({ cups: 5 });

    const id = crypto.randomUUID(); await apply(entryOp(id));
    await apply(entryOp(id, { kind: "delete", base_rev: 1, payload: {} }));
    expect((await apply(entryOp(id, { kind: "update", base_rev: 1, payload: entryRow(id, { slot: "meal-3" }) }))).status).toBe("deleted");
    expect(await apply(entryOp(id, { kind: "restore", base_rev: 2, payload: {} }))).toMatchObject({ status: "applied", rev: 3 });

    const mark = (await changes(0)).at(-1)?.seq ?? 0;
    const ids = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    for (const x of ids) await apply(entryOp(x));
    const batch = await changes(mark);
    expect([batch.map((r) => r.entity_key), batch.map((r) => r.seq)]).toEqual([ids, [mark + 1, mark + 2, mark + 3]]);
    const [all, first] = [await changes(0), await changes(0, 2)];
    expect([...first, ...(await changes(first.at(-1)!.seq))].map((r) => r.seq)).toEqual(all.map((r) => r.seq));
  });
});
