/**
 * A small stateful stand-in for PostgREST over `training_sessions` and `health_workouts`, for the
 * JADOS 05a tests. It enforces what the migrations promise and the code leans on: the primary key,
 * one live session per account, one workout per `request_id` (removed rows included), the window
 * checks, owner-only rows, and an update that matches nothing when `rev` moved. It stands in for the
 * SQL, it does not prove it: tests/migrations/jados-training-sessions-db.test.ts does, on Postgres.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type DbRow = Record<string, unknown>;
type Err = { code: string; message: string };
type Answer = { data: unknown; error: Err | null };

/** Postgres answers a timestamptz with a numeric offset, not with `Z`. */
const pgTime = (v: unknown) => (typeof v === "string" ? v.replace(/Z$/, "+00:00") : v);
const TIMES = ["started_at", "ended_at", "start_time", "end_time"];
const LIVE = ["active", "paused"];

export class TrainingDb {
  readonly tables: Record<string, DbRow[]> = { training_sessions: [], health_workouts: [] };
  /** Answers these errors, in order, to the next writes of a table (a crash between two writes). */
  readonly failNextWrite: { table: string; error: Err }[] = [];
  /** Runs once, after the next read of a table and before its caller writes (a race). */
  afterRead: { table: string; run: () => Promise<void> } | null = null;
  private nextId = 1;

  sessions(userId: string): DbRow[] { return this.tables.training_sessions.filter((r) => r.user_id === userId); }
  workouts(userId: string): DbRow[] {
    return this.tables.health_workouts.filter((r) => r.user_id === userId && r.deleted_at === null);
  }

  /** A synced HealthKit workout, as the ingest function leaves it (idempotent on the vendor id). */
  importWorkout(userId: string, w: { vendorId: string; modality: string; start: string; end: string; activeKcal: number }) {
    const seen = this.tables.health_workouts.some((r) => r.user_id === userId && r.vendor_workout_id === w.vendorId);
    if (seen) return;
    this.tables.health_workouts.push({ ...this.workoutDefaults(), user_id: userId, source_id: "source-watch",
      vendor_workout_id: w.vendorId, modality: w.modality, start_time: w.start, end_time: w.end, tz: "America/New_York",
      active_kcal: w.activeKcal, health_sources: { kind: "apple_healthkit" } });
  }

  client(userId: string): SupabaseClient {
    return { from: (table: string) => new Query(this, table, userId) } as unknown as SupabaseClient;
  }

  insert(table: string, userId: string, value: DbRow): Err | null {
    const row: DbRow = { ...(table === "health_workouts" ? this.workoutDefaults() : {}),
      ...JSON.parse(JSON.stringify(value)) as DbRow };
    if (row.user_id !== userId) return { code: "42501", message: "row-level security" };
    return this.violation(table, row, null) ?? (this.tables[table].push(row), null);
  }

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

  private workoutDefaults(): DbRow {
    return { id: `workout-${this.nextId++}`, source_id: null, vendor_workout_id: null, title: null, active_kcal: null,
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
      const at = this.db.failNextWrite.findIndex((f) => f.table === this.table);
      if (at >= 0) return { rows: [], error: this.db.failNextWrite.splice(at, 1)[0].error };
    }
    if (this.write?.op === "insert") {
      const error = this.db.insert(this.table, this.userId, this.write.value);
      return { rows: error ? [] : [rows[rows.length - 1]], error };
    }
    let found = rows.filter((r) => r.user_id === this.userId && this.filters.every((f) => f(r)));
    if (this.write) {
      for (const row of found) {
        const next = { ...row, ...JSON.parse(JSON.stringify(this.write.value)) as DbRow };
        const error = this.db.violation(this.table, next, row);
        if (error) return { rows: [], error };
        Object.assign(row, next);
      }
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
