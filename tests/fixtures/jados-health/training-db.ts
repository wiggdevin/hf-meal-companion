/** Stateful PostgREST stand-in for JADOS 05a (`training_sessions`, `health_workouts`, import links). */
import type { SupabaseClient } from "@supabase/supabase-js";
export type DbRow = Record<string, unknown>;
type Err = { code: string; message: string };
type Answer = { data: unknown; error: Err | null };
type StoreArgs = { p_session: DbRow; p_base_rev?: number; p_workout?: DbRow; p_correction?: DbRow };
type LinkArgs = { p_session_id: string; p_workout_id: string; p_action: string; p_request_id: string };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const pgTime = (v: unknown) => (typeof v === "string" ? v.replace(/Z$/, "+00:00") : v);
const [TIMES, LIVE] = [["started_at", "ended_at", "start_time", "end_time"], ["active", "paused"]];
const [UNIQUE, CHECK]: Err[] = [{ code: "23505", message: "duplicate key" }, { code: "23514", message: "check constraint" }];
const fail = (message: string, code = "P0001"): Answer => ({ data: null, error: { code, message } });
const errOf = (error: Err): Answer => ({ data: null, error });
const ms = (v: unknown) => Date.parse(v as string);
export class TrainingDb {
  readonly tables: Record<string, DbRow[]> = { training_sessions: [], health_workouts: [],
    training_import_links: [], training_import_link_requests: [] };
  readonly failNextWrite: { table: string; error: Err }[] = [];
  writesLeft = Infinity;
  afterWrite: { table: string; run: () => Promise<void> } | null = null;
  afterRead: { table: string; run: () => Promise<void> } | null = null;
  private nextId = 1;
  sessions = (u: string): DbRow[] => this.tables.training_sessions.filter((r) => r.user_id === u);
  workouts = (u: string): DbRow[] => this.tables.health_workouts.filter((r) => r.user_id === u && r.deleted_at === null);
  private find = (t: string, u: string, k: string, v: unknown) => this.tables[t].find((r) => r.user_id === u && r[k] === v);
  importWorkout(u: string, w: { vendorId: string; modality: string; start: string; end: string;
    activeKcal: number | null; tz?: string; title?: string | null }): string {
    const rec = { modality: w.modality, start_time: w.start, end_time: w.end, tz: w.tz ?? "America/New_York",
      active_kcal: w.activeKcal, ...(w.title !== undefined ? { title: w.title } : {}) };
    const seen = this.find("health_workouts", u, "vendor_workout_id", w.vendorId);
    if (seen?.deleted_at === null) Object.assign(seen, rec, { rev: (seen.rev as number) + 1 });
    if (seen) return seen.id as string;
    const row: DbRow = { ...this.workoutDefaults(), user_id: u, source_id: "source-watch",
      vendor_workout_id: w.vendorId, ...rec, health_sources: { kind: "apple_healthkit" } };
    return (this.tables.health_workouts.push(row), row.id as string);
  }
  client = (u: string): SupabaseClient => ({ from: (t: string) => new Query(this, t, u), rpc: (name: string, args: DbRow) => {
    if (name === "store_training_session") return this.store(u, clone(args) as unknown as StoreArgs);
    if (name === "set_training_import_link") return this.setImportLink(u, clone(args) as unknown as LinkArgs);
    throw new Error(`no stand-in for ${name}`);
  } }) as unknown as SupabaseClient;
  lost = (t: string): Err | null => {
    const i = this.failNextWrite.findIndex((f) => f.table === t);
    return i < 0 ? null : this.failNextWrite.splice(i, 1)[0].error;
  };
  send = (): Err | null => (this.writesLeft <= 0 ? { code: "08006", message: "connection lost" } : (this.writesLeft -= 1, null));
  async committed(t: string): Promise<void> {
    if (this.afterWrite?.table === t) { const { run } = this.afterWrite; this.afterWrite = null; await run(); }
  }
  private async store(u: string, args: StoreArgs): Promise<Answer> {
    await Promise.resolve();
    const gone = this.send(); if (gone) return errOf(gone);
    const snap = Object.entries(this.tables).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))] as const);
    const ans = this.storeBoth(u, args);
    if (ans.error) for (const [t, rows] of snap) this.tables[t] = rows;
    else if (ans.data === true) await this.committed("training_sessions");
    return ans;
  }
  private storeBoth(u: string, { p_session: s, p_base_rev, p_workout, p_correction }: StoreArgs): Answer {
    if (!((s.rev as number) > (p_base_rev ?? 0))) return fail("the new rev must come after the base rev", "22023");
    if (p_base_rev === undefined && s.status === "finished" && !p_workout) return fail("a finished session needs its workout", "22023");
    const lostS = this.lost("training_sessions"); if (lostS) return errOf(lostS);
    if (p_base_rev === undefined) { const e = this.insert("training_sessions", u, s); if (e) return errOf(e); } else {
      const row = this.sessions(u).find((r) => s.user_id === u && r.id === s.id && r.rev === p_base_rev);
      if (!row) return { data: false, error: null };
      const e = this.violation("training_sessions", { ...row, ...s }, row); if (e) return errOf(e);
      Object.assign(row, s);
    }
    const request_id = `training:${s.id as string}`;
    const workout = this.find("health_workouts", u, "request_id", request_id);
    if (p_workout) {
      if (workout) return fail("workout_taken");
      const e = this.lost("health_workouts") ?? this.insert("health_workouts", u, { user_id: u, request_id, ...p_workout });
      if (e) return errOf(e);
    }
    if (p_correction && workout?.deleted_at === null) {
      const next: DbRow = { ...workout, ...p_correction, rev: (workout.rev as number) + 1 };
      const e = this.lost("health_workouts"); if (e) return errOf(e);
      const mins = (ms(next.end_time) - ms(next.start_time)) / 60_000;
      if (("start_time" in p_correction || "end_time" in p_correction) && !(mins > 0 && mins <= 1440)) return fail("workout_window");
      Object.assign(workout, next);
    }
    return { data: true, error: null };
  }
  insert(t: string, u: string, value: DbRow): Err | null {
    const row: DbRow = { ...(t === "health_workouts" ? this.workoutDefaults() : {}), ...clone(value) };
    return row.user_id !== u ? { code: "42501", message: "row-level security" }
      : this.violation(t, row, null) ?? (this.tables[t].push(row), null);
  }
  violation(t: string, row: DbRow, self: DbRow | null): Err | null {
    const others = this.tables[t].filter((r) => r !== self && r.user_id === row.user_id);
    if (others.some((r) => r.id === row.id)) return UNIQUE;
    if (t === "training_sessions") {
      if (LIVE.includes(row.status as string) && others.some((r) => LIVE.includes(r.status as string))) return UNIQUE;
      if ((row.status === "finished") !== (row.ended_at !== null)) return CHECK;
      if (row.ended_at !== null && !(ms(row.ended_at) > ms(row.started_at))) return CHECK;
      return row.kind === "lift" && row.distance_m !== null ? CHECK : null;
    }
    if (row.request_id !== null && others.some((r) => r.request_id === row.request_id)) return UNIQUE;
    return ms(row.end_time) > ms(row.start_time) ? null : CHECK;
  }
  private async setImportLink(u: string, { p_session_id: sid, p_workout_id: wid, p_action: act, p_request_id: rid }: LinkArgs) {
    await Promise.resolve();
    const gone = this.send() ?? this.lost("training_import_links"); if (gone) return errOf(gone);
    if (!sid || !wid || (act !== "link" && act !== "unlink") || !rid || rid.length > 100) return fail("invalid link request", "22023");
    const prev = this.find("training_import_link_requests", u, "request_id", rid);
    if (prev) return prev.session_id === sid && prev.workout_id === wid && prev.action === act
      ? { data: "replayed", error: null } : fail("idempotency_conflict");
    const [s, w] = [this.find("training_sessions", u, "id", sid), this.find("health_workouts", u, "id", wid)];
    const bad = !s ? "session_not_found" : s.status !== "finished" ? "session_not_finished"
      : !w || (act === "link" && w.deleted_at !== null) ? "workout_not_found" : w.source_id === null ? "not_an_import" : null;
    if (bad) return fail(bad);
    const links = this.tables.training_import_links;
    if (act === "link") {
      const other = (l: DbRow, k: string, v: string) => l.user_id === u && l.status === "linked" && l[k] === v;
      if (links.some((l) => other(l, "workout_id", wid) && l.session_id !== sid)) return fail("import_already_linked");
      for (const l of links) {
        if (other(l, "session_id", sid) && l.workout_id !== wid
          && this.tables.health_workouts.some((x) => x.id === l.workout_id && x.deleted_at !== null)) l.status = "unlinked";
      }
      if (links.some((l) => other(l, "session_id", sid) && l.workout_id !== wid)) return fail("session_already_linked");
    }
    const existing = links.find((l) => l.user_id === u && l.session_id === sid && l.workout_id === wid);
    const [status, now] = [act === "link" ? "linked" : "unlinked", new Date().toISOString()];
    if (existing) Object.assign(existing, { status, request_id: rid, updated_at: now });
    else links.push({ user_id: u, session_id: sid, workout_id: wid, status, request_id: rid, created_at: now, updated_at: now });
    this.tables.training_import_link_requests.push({ user_id: u, request_id: rid, session_id: sid,
      workout_id: wid, action: act, created_at: now });
    return (await this.committed("training_import_links"), { data: "applied", error: null });
  }
  private workoutDefaults = (): DbRow => ({ id: `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`,
    source_id: null, vendor_workout_id: null, title: null, active_kcal: null, distance_m: null, avg_hr_bpm: null,
    rpe: null, notes: null, request_id: null, rev: 1, deleted_at: null, health_sources: null });
}
const elementsOf = (lit: string): string[] => [...lit.slice(1, -1).matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)]
  .map((m) => (m[1] === undefined ? m[2].trim() : m[1].replace(/\\(.)/g, "$1")));
class Query implements PromiseLike<Answer> {
  private filters: ((r: DbRow) => boolean)[] = [];
  private write: { op: "insert" | "update"; value: DbRow } | null = null;
  private sort: { column: string; ascending: boolean }[] = []; private first = 0; private max = Infinity;
  constructor(private readonly db: TrainingDb, private readonly table: string, private readonly userId: string) {}
  select = () => this;
  insert = (value: DbRow) => (this.write = { op: "insert", value }, this);
  update = (value: DbRow) => (this.write = { op: "update", value }, this);
  private where = (f: (r: DbRow) => boolean) => (this.filters.push(f), this);
  eq = (c: string, v: unknown) => this.where((r) => r[c] === v);
  neq = (c: string, v: unknown) => this.where((r) => r[c] !== v);
  is = (c: string, v: unknown) => this.where((r) => r[c] === v);
  in = (c: string, v: unknown[]) => this.where((r) => v.includes(r[c]));
  contains = (c: string, v: string | unknown[]) => {
    const wanted = elementsOf(typeof v === "string" ? v : `{${v.join(",")}}`);
    return this.where((r) => wanted.every((x) => (r[c] as unknown[]).includes(x)));
  };
  overlaps = (c: string, v: string) => { const wanted = elementsOf(v); return this.where((r) => wanted.some((x) => (r[c] as unknown[]).includes(x))); };
  gte = (c: string, v: string) => this.where((r) => ms(r[c]) >= ms(v));
  lt = (c: string, v: string) => this.where((r) => ms(r[c]) < ms(v));
  order = (column: string, o: { ascending: boolean }) => (this.sort.push({ column, ascending: o.ascending }), this);
  limit = (n: number) => (this.max = n, this);
  range = (from: number, to: number) => (this.first = from, this.max = to - from + 1, this);
  private async run(): Promise<{ rows: DbRow[]; error: Err | null }> {
    await Promise.resolve(); // interleave concurrent requests
    const rows = this.db.tables[this.table];
    if (this.write) { const e = this.db.send() ?? this.db.lost(this.table); if (e) return { rows: [], error: e }; }
    if (this.write?.op === "insert") {
      const e = this.db.insert(this.table, this.userId, this.write.value);
      if (!e) await this.db.committed(this.table);
      return { rows: e ? [] : [rows[rows.length - 1]], error: e };
    }
    let found = rows.filter((r) => r.user_id === this.userId && this.filters.every((f) => f(r)));
    if (this.write) {
      for (const row of found) {
        const next = { ...row, ...clone(this.write.value) };
        const e = this.db.violation(this.table, next, row); if (e) return { rows: [], error: e };
        Object.assign(row, next);
      }
      if (found.length) await this.db.committed(this.table);
      return { rows: found, error: null };
    }
    const order = (v: unknown) => (TIMES.includes(v as string) ? ms : String);
    found = [...found].sort((a, b) => this.sort.reduce((by, { column: col, ascending }) => {
      const [x, y] = [a, b].map((r) => order(col)(r[col])); return by || (x === y ? 0 : (x > y) === ascending ? 1 : -1);
    }, 0));
    const answer = clone(found.slice(this.first, this.first + this.max));
    if (this.db.afterRead?.table === this.table) { const { run } = this.db.afterRead; this.db.afterRead = null; await run(); }
    return { rows: answer, error: null };
  }
  private static out = (r: DbRow): DbRow => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TIMES.includes(k) ? pgTime(v) : v]));
  async maybeSingle(): Promise<Answer> {
    const { rows, error } = await this.run();
    if (error) return errOf(error);
    return rows.length > 1 ? fail("more than one row", "PGRST116") : { data: rows[0] ? Query.out(rows[0]) : null, error: null };
  }
  then<A = Answer, B = never>(ok?: ((v: Answer) => A | PromiseLike<A>) | null, no?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return this.run().then(({ rows, error }) => ({ data: error ? null : rows.map(Query.out), error })).then(ok, no);
  }
}
