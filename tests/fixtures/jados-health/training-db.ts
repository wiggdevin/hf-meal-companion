/**
 * A small stateful stand-in for PostgREST over `training_sessions` and `health_workouts`, for the
 * JADOS 05a tests. It enforces what the migrations promise and the code leans on: the primary key,
 * one live session per account, one workout per `request_id` (removed rows included), the window
 * checks, owner-only rows, an update that matches nothing when `rev` moved, and
 * `store_training_session`, which keeps both writes or neither. It stands in for the SQL, it does not
 * prove it: tests/migrations/jados-training-sessions-db.test.ts and
 * tests/health/training-store-db.test.ts do, on Postgres.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type DbRow = Record<string, unknown>;
type Err = { code: string; message: string };
type Answer = { data: unknown; error: Err | null };
type StoreArgs = { p_session: DbRow; p_base_rev?: number; p_workout?: DbRow; p_correction?: DbRow };
type LinkArgs = { p_session_id: string; p_workout_id: string; p_action: string; p_request_id: string };

/** Postgres answers a timestamptz with a numeric offset, not with `Z`. */
const pgTime = (v: unknown) => (typeof v === "string" ? v.replace(/Z$/, "+00:00") : v);
const TIMES = ["started_at", "ended_at", "start_time", "end_time"];
const LIVE = ["active", "paused"];

export class TrainingDb {
  readonly tables: Record<string, DbRow[]> = {
    training_sessions: [], health_workouts: [], training_import_links: [], training_import_link_requests: [],
  };
  /** Answers these errors, in order, to the next writes of a table. */
  readonly failNextWrite: { table: string; error: Err }[] = [];
  /** How many more write requests arrive before the connection is gone. A transaction is one. */
  writesLeft = Infinity;
  /** Runs once, after the next committed write of a table and before its caller hears of it (a race). */
  afterWrite: { table: string; run: () => Promise<void> } | null = null;
  /** Runs once, after the next read of a table and before its caller writes (a race). */
  afterRead: { table: string; run: () => Promise<void> } | null = null;
  private nextId = 1;

  sessions(userId: string): DbRow[] { return this.tables.training_sessions.filter((r) => r.user_id === userId); }
  workouts(userId: string): DbRow[] {
    return this.tables.health_workouts.filter((r) => r.user_id === userId && r.deleted_at === null);
  }

  /**
   * A synced HealthKit workout, as the ingest function leaves it: one row per vendor id, and a record
   * sent again replaces its figures unless the row was removed (20270113090100_health_ingest_v2.sql).
   */
  importWorkout(userId: string,
    w: { vendorId: string; modality: string; start: string; end: string; activeKcal: number | null; tz?: string;
      title?: string | null }): string {
    const record = { modality: w.modality, start_time: w.start, end_time: w.end, tz: w.tz ?? "America/New_York",
      active_kcal: w.activeKcal, ...(w.title !== undefined ? { title: w.title } : {}) };
    const seen = this.tables.health_workouts.find((r) => r.user_id === userId && r.vendor_workout_id === w.vendorId);
    if (seen?.deleted_at === null) Object.assign(seen, record, { rev: (seen.rev as number) + 1 });
    if (seen) return seen.id as string;
    const row: DbRow = { ...this.workoutDefaults(), user_id: userId, source_id: "source-watch",
      vendor_workout_id: w.vendorId, ...record, health_sources: { kind: "apple_healthkit" } };
    this.tables.health_workouts.push(row);
    return row.id as string;
  }

  client(userId: string): SupabaseClient {
    return { from: (table: string) => new Query(this, table, userId),
      rpc: (name: string, args: Record<string, unknown>) => {
        if (name === "store_training_session") {
          return this.store(userId, JSON.parse(JSON.stringify(args)) as StoreArgs);
        }
        if (name === "set_training_import_link") {
          return this.setImportLink(userId, JSON.parse(JSON.stringify(args)) as LinkArgs);
        }
        throw new Error(`no stand-in for ${name}`);
      } } as unknown as SupabaseClient;
  }

  /** The error the next write of a table meets before it does anything, if any. */
  lost(table: string): Err | null {
    const at = this.failNextWrite.findIndex((f) => f.table === table);
    return at < 0 ? null : this.failNextWrite.splice(at, 1)[0].error;
  }
  /** One write request leaves the app. */
  send(): Err | null {
    if (this.writesLeft <= 0) return { code: "08006", message: "connection lost" };
    this.writesLeft -= 1;
    return null;
  }
  async committed(table: string): Promise<void> {
    const race = this.afterWrite;
    if (race?.table !== table) return;
    this.afterWrite = null;
    await race.run();
  }

  private async store(userId: string, args: StoreArgs): Promise<Answer> {
    await Promise.resolve();
    const gone = this.send();
    if (gone) return { data: null, error: gone };
    const before = Object.entries(this.tables).map(([table, rows]) => [table, rows.map((r) => ({ ...r }))] as const);
    const answer = this.storeBoth(userId, args);
    if (answer.error) for (const [table, rows] of before) this.tables[table] = rows;
    else if (answer.data === true) await this.committed("training_sessions");
    return answer;
  }

  /** The statements of the SQL function, with no wait between them. The caller undoes a failure. */
  private storeBoth(userId: string, { p_session: s, p_base_rev, p_workout, p_correction }: StoreArgs): Answer {
    const no = (error: Err): Answer => ({ data: null, error });
    if (!((s.rev as number) > (p_base_rev ?? 0))) return no({ code: "22023", message: "the new rev must come after the base rev" });
    if (p_base_rev === undefined && s.status === "finished" && !p_workout) {
      return no({ code: "22023", message: "a finished session needs its workout" });
    }
    const lostSession = this.lost("training_sessions");
    if (lostSession) return no(lostSession);
    if (p_base_rev === undefined) {
      const error = this.insert("training_sessions", userId, s);
      if (error) return no(error);
    } else {
      const row = this.sessions(userId).find((r) => s.user_id === userId && r.id === s.id && r.rev === p_base_rev);
      if (!row) return { data: false, error: null };
      const error = this.violation("training_sessions", { ...row, ...s }, row);
      if (error) return no(error);
      Object.assign(row, s);
    }
    const request_id = `training:${s.id as string}`;
    const workout = this.tables.health_workouts.find((r) => r.user_id === userId && r.request_id === request_id);
    if (p_workout) {
      if (workout) return no({ code: "P0001", message: "workout_taken" });
      const error = this.lost("health_workouts")
        ?? this.insert("health_workouts", userId, { user_id: userId, request_id, ...p_workout });
      if (error) return no(error);
    }
    if (p_correction && workout && workout.deleted_at === null) {
      const next: DbRow = { ...workout, ...p_correction, rev: (workout.rev as number) + 1 };
      const error = this.lost("health_workouts");
      if (error) return no(error);
      const minutes = (Date.parse(next.end_time as string) - Date.parse(next.start_time as string)) / 60_000;
      if (("start_time" in p_correction || "end_time" in p_correction) && !(minutes > 0 && minutes <= 1440)) {
        return no({ code: "P0001", message: "workout_window" });
      }
      Object.assign(workout, next);
    }
    return { data: true, error: null };
  }

  insert(table: string, userId: string, value: DbRow): Err | null {
    const row: DbRow = { ...(table === "health_workouts" ? this.workoutDefaults() : {}),
      ...JSON.parse(JSON.stringify(value)) as DbRow };
    if (row.user_id !== userId) return { code: "42501", message: "row-level security" };
    return this.violation(table, row, null) ?? (this.tables[table].push(row), null);
  }

  /** Not here: the refusal of `infinity`. Tests put one in a stored row and change that row again. */
  violation(table: string, row: DbRow, self: DbRow | null): Err | null {
    const others = this.tables[table].filter((r) => r !== self && r.user_id === row.user_id);
    const unique = { code: "23505", message: "duplicate key" };
    const check = { code: "23514", message: "check constraint" };
    if (others.some((r) => r.id === row.id)) return unique;
    if (table === "training_sessions") {
      if (LIVE.includes(row.status as string) && others.some((r) => LIVE.includes(r.status as string))) return unique;
      if ((row.status === "finished") !== (row.ended_at !== null)) return check;
      if (row.ended_at !== null && !(Date.parse(row.ended_at as string) > Date.parse(row.started_at as string))) return check;
      return row.kind === "lift" && row.distance_m !== null ? check : null;
    }
    if (row.request_id !== null && others.some((r) => r.request_id === row.request_id)) return unique;
    return Date.parse(row.end_time as string) > Date.parse(row.start_time as string) ? null : check;
  }

  private async setImportLink(userId: string, args: LinkArgs): Promise<Answer> {
    await Promise.resolve();
    const gone = this.send() ?? this.lost("training_import_links");
    if (gone) return { data: null, error: gone };
    const no = (message: string, code = "P0001"): Answer => ({ data: null, error: { code, message } });
    const { p_session_id, p_workout_id, p_action, p_request_id } = args;
    if (!p_session_id || !p_workout_id || (p_action !== "link" && p_action !== "unlink")
      || !p_request_id || p_request_id.length > 100) {
      return no("invalid link request", "22023");
    }
    const prev = this.tables.training_import_link_requests
      .find((r) => r.user_id === userId && r.request_id === p_request_id);
    if (prev) {
      if (prev.session_id === p_session_id && prev.workout_id === p_workout_id && prev.action === p_action) {
        return { data: "replayed", error: null };
      }
      return no("idempotency_conflict");
    }
    const session = this.tables.training_sessions.find((r) => r.user_id === userId && r.id === p_session_id);
    if (!session) return no("session_not_found");
    if (session.status !== "finished") return no("session_not_finished");
    const workout = this.tables.health_workouts.find((r) => r.user_id === userId && r.id === p_workout_id);
    if (!workout) return no("workout_not_found");
    if (workout.source_id === null) return no("not_an_import");
    if (p_action === "link" && workout.deleted_at !== null) return no("workout_not_found");

    const links = this.tables.training_import_links;
    if (p_action === "link") {
      if (links.some((l) => l.user_id === userId && l.workout_id === p_workout_id
        && l.status === "linked" && l.session_id !== p_session_id)) {
        return no("import_already_linked");
      }
      for (const l of links) {
        if (l.user_id === userId && l.session_id === p_session_id && l.status === "linked" && l.workout_id !== p_workout_id
          && this.tables.health_workouts.some((w) => w.id === l.workout_id && w.deleted_at !== null)) l.status = "unlinked";
      }
      if (links.some((l) => l.user_id === userId && l.session_id === p_session_id
        && l.status === "linked" && l.workout_id !== p_workout_id)) {
        return no("session_already_linked");
      }
    }
    const existing = links.find((l) => l.user_id === userId && l.session_id === p_session_id && l.workout_id === p_workout_id);
    const status = p_action === "link" ? "linked" : "unlinked";
    const now = new Date().toISOString();
    if (existing) Object.assign(existing, { status, request_id: p_request_id, updated_at: now });
    else links.push({ user_id: userId, session_id: p_session_id, workout_id: p_workout_id, status,
      request_id: p_request_id, created_at: now, updated_at: now });
    this.tables.training_import_link_requests.push({ user_id: userId, request_id: p_request_id,
      session_id: p_session_id, workout_id: p_workout_id, action: p_action, created_at: now });
    await this.committed("training_import_links");
    return { data: "applied", error: null };
  }

  private workoutDefaults(): DbRow {
    const id = `00000000-0000-4000-8000-${String(this.nextId++).padStart(12, "0")}`;
    return { id, source_id: null, vendor_workout_id: null, title: null, active_kcal: null,
      distance_m: null, avg_hr_bpm: null, rpe: null, notes: null, request_id: null, rev: 1, deleted_at: null,
      health_sources: null };
  }
}

/** The elements of a one-dimensional Postgres array literal. */
function elementsOf(literal: string): string[] {
  return [...literal.slice(1, -1).matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)]
    .map((m) => (m[1] === undefined ? m[2].trim() : m[1].replace(/\\(.)/g, "$1")));
}

class Query implements PromiseLike<Answer> {
  private filters: ((r: DbRow) => boolean)[] = [];
  private write: { op: "insert" | "update"; value: DbRow } | null = null;
  private sort: { column: string; ascending: boolean } | null = null;
  private max = Infinity;

  constructor(private readonly db: TrainingDb, private readonly table: string, private readonly userId: string) {}

  select() { return this; }
  insert(value: DbRow) { this.write = { op: "insert", value }; return this; }
  update(value: DbRow) { this.write = { op: "update", value }; return this; }
  private where(f: (r: DbRow) => boolean) { this.filters.push(f); return this; }
  eq(c: string, v: unknown) { return this.where((r) => r[c] === v); }
  neq(c: string, v: unknown) { return this.where((r) => r[c] !== v); }
  is(c: string, v: unknown) { return this.where((r) => r[c] === v); }
  in(c: string, v: unknown[]) { return this.where((r) => v.includes(r[c])); }
  /** As the client library sends it: an array is joined with commas and nothing is quoted. */
  contains(c: string, v: string | unknown[]) {
    const wanted = elementsOf(typeof v === "string" ? v : `{${v.join(",")}}`);
    return this.where((r) => wanted.every((x) => (r[c] as unknown[]).includes(x)));
  }
  gte(c: string, v: string) { return this.where((r) => Date.parse(r[c] as string) >= Date.parse(v)); }
  lt(c: string, v: string) { return this.where((r) => Date.parse(r[c] as string) < Date.parse(v)); }
  order(column: string, o: { ascending: boolean }) { this.sort = { column, ascending: o.ascending }; return this; }
  limit(n: number) { this.max = n; return this; }

  private async run(): Promise<{ rows: DbRow[]; error: Err | null }> {
    await Promise.resolve(); // two requests in flight interleave here, as they do over the network
    const rows = this.db.tables[this.table];
    if (this.write) {
      const error = this.db.send() ?? this.db.lost(this.table);
      if (error) return { rows: [], error };
    }
    if (this.write?.op === "insert") {
      const error = this.db.insert(this.table, this.userId, this.write.value);
      const added = error ? [] : [rows[rows.length - 1]];
      if (!error) await this.db.committed(this.table);
      return { rows: added, error };
    }
    let found = rows.filter((r) => r.user_id === this.userId && this.filters.every((f) => f(r)));
    if (this.write) {
      for (const row of found) {
        const next = { ...row, ...JSON.parse(JSON.stringify(this.write.value)) as DbRow };
        const error = this.db.violation(this.table, next, row);
        if (error) return { rows: [], error };
        Object.assign(row, next);
      }
      if (found.length > 0) await this.db.committed(this.table);
      return { rows: found, error: null };
    }
    const { sort } = this;
    if (sort) {
      found = [...found].sort((a, b) => (sort.ascending ? 1 : -1)
        * (Date.parse(a[sort.column] as string) - Date.parse(b[sort.column] as string)));
    }
    const answer = JSON.parse(JSON.stringify(found.slice(0, this.max))) as DbRow[];
    const race = this.db.afterRead;
    if (race?.table === this.table) {
      this.db.afterRead = null;
      await race.run();
    }
    return { rows: answer, error: null };
  }

  private static out(r: DbRow): DbRow {
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, TIMES.includes(k) ? pgTime(v) : v]));
  }

  async maybeSingle(): Promise<Answer> {
    const { rows, error } = await this.run();
    if (error) return { data: null, error };
    if (rows.length > 1) return { data: null, error: { code: "PGRST116", message: "more than one row" } };
    return { data: rows.length === 1 ? Query.out(rows[0]) : null, error: null };
  }

  then<A = Answer, B = never>(ok?: ((v: Answer) => A | PromiseLike<A>) | null,
    no?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.run().then(({ rows, error }) => ({ data: error ? null : rows.map(Query.out), error })).then(ok, no);
  }
}
