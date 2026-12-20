import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { BACKUP_TABLES } from "@/lib/server/backup-tables";
import { PAGE, START, afterFilter, manifestPath, parseCursor, partPath, partText, serializeCursor,
  type BackupCursor } from "@/lib/server/backup-dump";
import { adminClient } from "@/lib/server/admin";
import { HARD_STOP_MS } from "@/lib/server/job-cursor";
import { cmpAny, cronReq, expectJson, makeExportDb, type DbRow } from "./_helpers";

const fresh = () => ({ tableData: {} as Record<string, DbRow[]>, uploads: new Map<string, Buffer>(),
  uploadLog: [] as string[], run: null as DbRow | null, cursorRow: null as DbRow | null, claimFails: false,
  uploadFails: false, hangUpload: false, hangManifest: false, completionFails: false, doneSaveFails: false,
  hung: [] as string[], failTable: null as string | null, orders: {} as Record<string, string[]>,
  pageReads: {} as Record<string, number>, onPageRead: null as ((t: string, r: number) => void) | null,
  onUpload: null as ((r: ReadableStreamDefaultReader<Uint8Array>) => Promise<Uint8Array[]>) | null });
let st = fresh();
const fail = (message: string) => ({ data: null, error: { message } });
async function drain(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const rd = body.getReader(), chunks = st.onUpload ? await st.onUpload(rd) : [];
  for (;;) { const { value, done } = await rd.read(); if (done) break; chunks.push(value); }
  return Buffer.concat(chunks);
}
vi.mock("@/lib/server/admin", () => ({ adminClient: () => Object.assign(makeExportDb(st.tableData, {
  rpc: async (fn, args) => {
    if (fn !== "claim_job_cursor") throw new Error(`unexpected rpc ${fn}`);
    if (st.claimFails) return fail("relation job_cursors does not exist");
    const now = Date.now();
    st.cursorRow ??= { after_key: null, listed: false, retry_keys: [], relist: false, done: false,
      pass_started_at: new Date(now).toISOString(), lease_owner: null, lease_until: null };
    if (st.cursorRow.lease_until !== null && (st.cursorRow.lease_until as number) >= now) return { data: [], error: null };
    st.cursorRow = { ...st.cursorRow, lease_owner: args.p_owner, lease_until: now + (args.p_lease_seconds as number) * 1000 };
    const { after_key, listed, retry_keys, relist, done, pass_started_at } = st.cursorRow;
    return { data: [{ after_key, listed, retry_keys, relist, done, pass_started_at }], error: null };
  },
  onQuery: (s) => {
    if (s.table === "job_cursors" && s.op === "update") {
      const f = s.payload as DbRow, owner = s.filters.find((x) => x.col === "lease_owner")?.val;
      if (st.doneSaveFails && f.done === true) return fail("save failed");
      if (!st.cursorRow || st.cursorRow.lease_owner !== owner) return { data: [], error: null };
      st.cursorRow = { ...st.cursorRow, ...f };
      return { data: [{ job: "backup" }], error: null };
    }
    if (s.table === "backup_runs" && s.op === "upsert") {
      const row = s.payload as DbRow;
      if (row.status === "ok" && st.completionFails) return fail("completion failed");
      st.run = { ...(st.run ?? {}), ...row };
      return { data: null, error: null };
    }
    st.orders[s.table] = s.orders.map((o) => o.col);
    st.pageReads[s.table] = (st.pageReads[s.table] ?? 0) + 1;
    st.onPageRead?.(s.table, st.pageReads[s.table]);
    return s.table === st.failTable ? fail("read failed") : undefined;
  },
}).client, { storage: { from: () => ({ upload: async (path: string, body: ReadableStream<Uint8Array> | string) => {
  st.uploadLog.push(path);
  if (st.uploadFails) return { error: { message: "upload failed" } };
  if (st.hangUpload || (st.hangManifest && !path.includes("/part-"))) { st.hung.push(path); return new Promise(() => undefined); }
  st.uploads.set(path, typeof body === "string" ? Buffer.from(body) : await drain(body));
  return { error: null };
} }) } }) }));
const { GET, POST } = await import("@/app/api/jobs/backup/route");
const req = (m: "GET" | "POST" = "POST", tok: string | null = "test-cron-secret") =>
  cronReq("https://app.test/api/jobs/backup", m, tok ?? undefined);
const post = () => POST(req()), today = () => new Date(Date.now()).toISOString().slice(0, 10);
const json = (p: string) => JSON.parse(st.uploads.get(p)!.toString("utf8")), manifest = () => json(manifestPath(today()));
const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `row-${String(i).padStart(5, "0")}` }));
const expectErr = (re: RegExp) => { expect(st.run).toMatchObject({ status: "error" }); expect(String(st.run!.error)).toMatch(re); };
function restored(): Record<string, DbRow[]> {
  const m = manifest(), out: Record<string, DbRow[]> = {};
  expect(m.format).toBe("user-table-export-v2");
  for (const path of m.parts as string[]) {
    const part = json(path);
    expect(part.format).toBe("user-table-export-v2-part");
    for (const [k, rows] of Object.entries(part.tables as Record<string, DbRow[]>)) out[k] = [...(out[k] ?? []), ...rows];
  }
  return out;
}
function clocked(onTick?: () => void) {
  let t = Date.UTC(2026, 9, 10, 3, 45);
  vi.spyOn(Date, "now").mockImplementation(() => t);
  st.tableData.user_foods = ids(3500);
  st.onPageRead = (tbl) => { if (tbl === "user_foods") { t += 100_000; onTick?.(); } };
}
async function readPart(cursor: BackupCursor, maxBytes: number) {
  const progress: { next?: BackupCursor } = {};
  let text = "";
  for await (const p of partText(adminClient(), cursor,
    { passStartedAt: new Date(), deadline: Number.MAX_SAFE_INTEGER, maxBytes }, progress)) text += p;
  return { rows: (JSON.parse(text).tables.user_foods as DbRow[] | undefined) ?? [], next: progress.next! };
}
async function hardStop(flag: "hangUpload" | "hangManifest", errRe: RegExp) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  st.tableData.user_foods = ids(10);
  st[flag] = true;
  const p = post();
  await vi.advanceTimersByTimeAsync(HARD_STOP_MS + 1_000);
  expect((await p).status).toBe(500);
  expectErr(errRe);
  st[flag] = false;
}
describe("scheduled user-table backup", () => {
  beforeEach(() => { resetRateLimits(); vi.stubEnv("CRON_SECRET", "test-cron-secret"); st = fresh(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  it("does not truncate past 1000 rows, orders by complete PK, and dumps every table (A083)", async () => {
    Object.assign(st.tableData, { user_foods: ids(1500), user_dietary_profiles: [{ user_id: "u", profile_id: "halal" }],
      user_allergen_checks: [{ user_id: "u", food_key: "f", allergen: "peanut" }],
      shopping_lines: [{ id: "line-1" }], recipe_plan_selections: [{ id: "sel-1" }] });
    expect((await post()).status).toBe(200);
    const dump = restored();
    expect([dump.user_foods, manifest().consistency, Object.keys(dump)])
      .toEqual([st.tableData.user_foods, "keyset", BACKUP_TABLES.map((t) => t.name)]);
    expect([st.orders.user_foods, st.orders.change_log, st.orders.recipe_items, st.orders.user_allergen_checks])
      .toEqual([["id"], ["user_id", "seq"], ["recipe_revision_id", "seq"], ["user_id", "food_key", "allergen"]]);
    for (const k of ["user_dietary_profiles", "user_allergen_checks", "shopping_lines", "recipe_plan_selections"]) {
      expect(dump[k]).toEqual(st.tableData[k]);
    }
  });
  it.each([
    ["a row on an earlier page is deleted", (rs: DbRow[]) => rs.filter((r) => r.id !== "row-00005")],
    ["a row is inserted below the read position", (rs: DbRow[]) => [...rs, { id: "row-00005a" }]],
  ])("pages by key: %s mid-dump, and no row is skipped or repeated (A122)", async (_, write) => {
    st.tableData.user_foods = ids(2500);
    const before = st.tableData.user_foods.map((r) => r.id);
    st.onPageRead = (t, r) => { if (t === "user_foods" && r === 2) st.tableData.user_foods = write(st.tableData.user_foods); };
    expect((await post()).status).toBe(200);
    expect(restored().user_foods.map((r) => r.id)).toEqual(before);
  });
  it("pages a composite key with special chars by tuple and builds the PostgREST filter", async () => {
    const odd = ["a,b", "c\"d", "e(f)", "g\\h", "i.j"], cols = ["user_id", "food_key", "allergen"];
    st.tableData.user_allergen_checks = Array.from({ length: 2300 }, (_, i) => ({
      user_id: `u${i % 3}`, food_key: `${odd[i % odd.length]}-${String(i).padStart(4, "0")}`, allergen: i % 2 ? "milk" : "egg" }));
    expect((await post()).status).toBe(200);
    const sorted = [...st.tableData.user_allergen_checks].sort((a, b) => {
      for (const c of cols) { const d = cmpAny(a[c], b[c]); if (d !== 0) return d; }
      return 0;
    });
    expect([restored().user_allergen_checks, st.pageReads.user_allergen_checks]).toEqual([sorted, 3]);
    expect(afterFilter(["user_id", "seq"], ["u,1", "7"])).toBe('user_id.gt."u,1",and(user_id.eq."u,1",seq.gt."7")');
    expect(afterFilter(["a"], ['x"y\\z'])).toBe('a.gt."x\\"y\\\\z"');
  });
  it("streams each part a page at a time: rows are read only as the upload pulls them (S3)", async () => {
    st.tableData.user_foods = ids(5000);
    let reads = -1;
    st.onUpload = async (rd) => {
      const taken: Uint8Array[] = [], dec = new TextDecoder();
      let seen = "";
      while (!seen.includes('"row-00000"')) {
        const { value, done } = await rd.read();
        if (done) break;
        taken.push(value);
        seen += dec.decode(value);
      }
      reads = st.pageReads.user_foods ?? 0;
      return taken;
    };
    expect((await post()).status).toBe(200);
    expect([reads > 0 && reads <= 2, st.pageReads.user_foods]).toEqual([true, 6]);
  });
  it("stops at its time budget and the next run continues the same pass (A123)", async () => {
    clocked();
    expect(await expectJson(await post(), 200)).toMatchObject({ ok: true, done: false, incomplete: true, parts: 1 });
    expect([st.run?.status, st.uploads.has(manifestPath(today()))]).toEqual(["running", false]);
    expect(parseCursor(st.cursorRow!.after_key as string)).toMatchObject(
      { table: "user_foods", after: ["row-02999"], part: 2, parts: [st.uploadLog[0]] });
    expect(st.cursorRow).toMatchObject({ lease_owner: null, done: false });
    expect(await expectJson(await post(), 200)).toMatchObject({ ok: true, done: true, parts: 2 });
    const parts = manifest().parts as string[];
    expect(parts).toEqual([st.uploadLog[0], st.uploadLog[1]]);
    expect([parts[0], parts[1].includes("/part-0002-"), parts[0].slice(-41) !== parts[1].slice(-41)])
      .toEqual([expect.stringMatching(new RegExp(`^meal-companion/${today()}/part-0001-[0-9a-f-]{36}\\.json$`)), true, true]);
    const bytes = st.uploads.get(parts[0])!.length + st.uploads.get(parts[1])!.length;
    expect([restored().user_foods, st.run, st.cursorRow]).toEqual([st.tableData.user_foods,
      expect.objectContaining({ status: "ok", bytes, error: null }),
      expect.objectContaining({ done: true, listed: true, lease_owner: null })]);
    expect(await expectJson(await post(), 200)).toMatchObject({ ok: true, alreadyDone: true });
    expect(st.uploadLog).toHaveLength(3);
  });
  it("bounds part and manifest uploads at the hard stop and recovers cleanly", async () => {
    await hardStop("hangUpload", /hard stop/);
    expect([parseCursor(st.cursorRow!.after_key as string), st.cursorRow])
      .toEqual([START, expect.objectContaining({ lease_owner: null, lease_until: null })]);
    expect((await post()).status).toBe(200);
    expect(st.hung).toHaveLength(1);
    st.uploads.set(st.hung[0], Buffer.from('{"stale":true}'));
    expect(manifest().parts).not.toContain(st.hung[0]);
    expect(restored().user_foods).toEqual(st.tableData.user_foods);
    st = fresh();
    await hardStop("hangManifest", /finishing the pass was still running at the hard stop/);
    expect(parseCursor(st.cursorRow!.after_key as string)).toMatchObject({ table: null, part: 2 });
    st.uploadLog = [];
    expect((await post()).status).toBe(200);
    expect([st.uploadLog, restored().user_foods]).toEqual([[manifestPath(today())], st.tableData.user_foods]);
  });
  it.each([
    ["doneSaveFails", /save failed/, { done: false, listed: true, lease_owner: null }, true],
    ["completionFails", /completion failed/, { listed: true, done: false }, true],
    ["uploadFails", /upload failed/, {}, false],
  ] as const)("retries cleanly after %s", async (flag, errRe, cur, manifestOnly) => {
    st[flag] = true;
    expect((await post()).status).toBe(500);
    expectErr(errRe);
    if (Object.keys(cur).length) expect(st.cursorRow).toMatchObject(cur);
    st[flag] = false;
    st.uploadLog = [];
    expect(await expectJson(await post(), 200)).toMatchObject({ ok: true, done: true });
    expect(st.run).toMatchObject({ status: "ok" });
    if (manifestOnly) expect([st.uploadLog, st.cursorRow?.done]).toEqual([[manifestPath(today())], true]);
  });
  it("fails on lost lease and resumes after a failed read without re-uploading completed parts", async () => {
    clocked(() => { st.cursorRow = { ...st.cursorRow!, lease_owner: "someone-else" }; });
    expect((await post()).status).toBe(500);
    expectErr(/lease lost/);
    st = fresh();
    clocked();
    expect((await post()).status).toBe(200);
    st.failTable = "recipe_items";
    expect((await post()).status).toBe(500);
    expectErr(/read failed/);
    expect(parseCursor(st.cursorRow!.after_key as string)).toMatchObject({ part: 2, after: ["row-02999"] });
    st.failTable = null;
    st.uploadLog = [];
    expect((await post()).status).toBe(200);
    expect([st.uploadLog.length, st.uploadLog[0].includes("/part-0002-"), st.uploadLog[1]])
      .toEqual([2, true, manifestPath(today())]);
    expect(restored().user_foods).toEqual(st.tableData.user_foods);
  });
  it("enforces live-lease 409, cursor-failure 503, bearer 401, GET parity and alreadyDone", async () => {
    st.claimFails = true;
    st.tableData.user_foods = ids(3);
    expect((await post()).status).toBe(503);
    expect([st.uploadLog, st.run, Object.keys(st.pageReads)]).toEqual([[], null, []]);
    st.claimFails = false;
    for (const tok of [null, "wrong"]) {
      expect((await GET(req("GET", tok))).status).toBe(401);
      expect([st.run, st.cursorRow, st.uploadLog]).toEqual([null, null, []]);
    }
    st.cursorRow = { after_key: null, listed: false, retry_keys: [], relist: false, done: false,
      pass_started_at: new Date().toISOString(), lease_owner: "other", lease_until: Date.now() + 60_000 };
    expect((await post()).status).toBe(409);
    expect(st.uploadLog).toEqual([]);
    st.cursorRow = null;
    expect((await GET(req("GET"))).status).toBe(200);
    expect([st.run?.status, st.uploads.has(manifestPath(today()))]).toEqual(["ok", true]);
    const written = st.uploadLog.length;
    expect(await expectJson(await post(), 200)).toMatchObject({ alreadyDone: true });
    expect(st.uploadLog).toHaveLength(written);
  });
  it("reads back only valid cursors, caps parts by UTF-8 bytes, and isolates oversized rows", async () => {
    const c = { table: "change_log", after: ["u", "12"], part: 3, parts: ["p1", "p2"], bytes: 99 };
    const { parts: _parts, ...older } = c;
    expect([parseCursor(serializeCursor(c)), parseCursor(JSON.stringify(older)), parseCursor("{"), PAGE])
      .toEqual([c, null, null, 1000]);
    for (const bad of [{ ...c, after: ["u"] }, { ...c, table: "nope" }, { ...c, parts: ["p1"] }]) {
      expect(parseCursor(serializeCursor(bad))).toBeNull();
    }
    expect(() => partPath("2026-10-10", 1, "not-a-run")).toThrow();
    // Multibyte chars: counting UTF-16 `.length` would let parts run ~2x past the byte cap.
    st.tableData.user_foods = Array.from({ length: 40 }, (_, i) =>
      ({ id: `row-${String(i).padStart(3, "0")}`, name: "é".repeat(20) + "🍎".repeat(10) }));
    const maxBytes = (Buffer.byteLength(JSON.stringify(st.tableData.user_foods[0])) + 1) * 7 + 3, joined: DbRow[] = [];
    let cursor: BackupCursor = START, parts = 0;
    while (cursor.table !== null) {
      const { rows, next } = await readPart(cursor, maxBytes);
      expect(rows.reduce((sum, r) => sum + Buffer.byteLength(JSON.stringify(r)) + 1, 0)).toBeLessThanOrEqual(maxBytes);
      joined.push(...rows);
      cursor = { ...next, parts: [...next.parts, `p${++parts}`] };
    }
    expect([joined, parts]).toEqual([st.tableData.user_foods, Math.ceil(40 / 7)]);
    st.tableData.user_foods = [{ id: "a", name: "x".repeat(500) }, { id: "b", name: "y".repeat(500) }];
    const solo = await readPart(START, 100);
    expect([solo.rows.map((r) => r.id), solo.next])
      .toEqual([["a"], expect.objectContaining({ table: "user_foods", after: ["a"], part: 2 })]);
  });
});
