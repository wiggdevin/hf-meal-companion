/**
 * An in-memory stand-in for `user_stores` and `user_store_tombstones`, with the parts of the
 * migration the routes lean on: the (user_id, place_id) key, the 12-store cap trigger (message
 * `user_stores_cap`, skipped for a store already saved), the `rev` bump on every update, the
 * suggestion stamp (strictly later than the last, with microseconds), and the tombstone written on
 * delete that a re-save continues and clears. It speaks just enough of the supabase-js query builder
 * (select, insert, upsert, update, delete, eq, in, order, range, single, maybeSingle).
 */
export type StoreRow = {
  user_id: string; place_id: string; name: string; lat: number | null; lon: number | null;
  aisle_order: string[] | null; suggested_order: string[] | null; suggested_at: string | null; rev: number;
};
type Tombstone = { user_id: string; place_id: string; rev: number };
type Result = { data: unknown; error: { message: string; code: string } | null };

export function makeStoresFake(initial: Partial<StoreRow>[] = []) {
  const rows: StoreRow[] = [];
  const tombstones: Tombstone[] = [];
  let tick = 0;
  /** A strictly increasing stamp with microseconds, like the touch trigger's clock_timestamp(). */
  const stamp = () => `2026-12-11T10:00:00.${String(++tick).padStart(6, "0")}+00:00`;
  const same = (r: { user_id: string; place_id: string }, v: Partial<StoreRow>) =>
    r.user_id === v.user_id && r.place_id === v.place_id;
  const insert = (value: Partial<StoreRow>): Result["error"] => {
    if (rows.some((r) => same(r, value))) {
      return { message: "duplicate key value violates unique constraint", code: "23505" };
    }
    if (rows.filter((r) => r.user_id === value.user_id).length >= 12) {
      return { message: "user_stores_cap", code: "P0001" };
    }
    const prior = tombstones.findIndex((t) => same(t, value));
    const continued = prior < 0 ? 1 : tombstones.splice(prior, 1)[0].rev + 1;
    rows.push({ lat: null, lon: null, aisle_order: null, suggested_order: null, suggested_at: null,
      ...value, rev: Math.max(value.rev ?? 1, continued) } as StoreRow);
    return null;
  };
  for (const row of initial) insert(row);

  class Query implements PromiseLike<Result> {
    private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    private payload: Partial<StoreRow>[] = [];
    private filters: [string, unknown][] = [];
    private members: [string, unknown[]][] = [];
    constructor(private readonly table: "user_stores" | "user_store_tombstones") {}
    private ignoreDuplicates = false;
    private sortBy: string[] = [];
    private window: [number, number] | null = null;
    private mode: "many" | "one" | "maybe" = "many";
    select() { return this; }
    insert(value: Partial<StoreRow> | Partial<StoreRow>[]) {
      this.op = "insert"; this.payload = Array.isArray(value) ? value : [value]; return this;
    }
    upsert(value: Partial<StoreRow>[], options: { ignoreDuplicates?: boolean } = {}) {
      this.op = "upsert"; this.payload = value; this.ignoreDuplicates = options.ignoreDuplicates === true; return this;
    }
    update(value: Partial<StoreRow>) { this.op = "update"; this.payload = [value]; return this; }
    delete() { this.op = "delete"; return this; }
    eq(column: string, value: unknown) { this.filters.push([column, value]); return this; }
    in(column: string, values: unknown[]) { this.members.push([column, values]); return this; }
    order(column: string) { this.sortBy.push(column); return this; }
    range(from: number, to: number) { this.window = [from, to]; return this; }
    single() { this.mode = "one"; return this; }
    maybeSingle() { this.mode = "maybe"; return this; }
    private matched() {
      const table: Record<string, unknown>[] = this.table === "user_stores" ? rows : tombstones;
      return table.filter((row) => this.filters.every(([c, v]) => row[c] === v)
        && this.members.every(([c, vs]) => vs.includes(row[c]))) as StoreRow[];
    }
    private run(): Result {
      if (this.table === "user_store_tombstones") {
        const found = this.matched().map((row) => ({ ...row }));
        return { data: found, error: null };
      }
      let out: StoreRow[] = [];
      if (this.op === "insert" || this.op === "upsert") {
        for (const value of this.payload) {
          if (this.op === "upsert" && this.ignoreDuplicates && rows.some((r) => same(r, value))) continue;
          const error = insert(value);
          if (error) return { data: null, error };
          out.push(rows[rows.length - 1]);
        }
      } else if (this.op === "update") {
        out = this.matched();
        for (const row of out) {
          const before = { order: row.suggested_order, at: row.suggested_at };
          Object.assign(row, this.payload[0], { rev: row.rev + 1 });
          const fresh = row.suggested_order !== null
            && (row.suggested_order?.join() !== before.order?.join() || row.suggested_at !== before.at);
          if (fresh) row.suggested_at = stamp();
        }
      } else if (this.op === "delete") {
        for (const row of this.matched()) {
          rows.splice(rows.indexOf(row), 1);
          const old = tombstones.find((t) => same(t, row));
          if (old) old.rev = Math.max(old.rev, row.rev);
          else tombstones.push({ user_id: row.user_id, place_id: row.place_id, rev: row.rev });
        }
      } else {
        out = this.matched();
        for (const column of [...this.sortBy].reverse()) {
          out = [...out].sort((a, b) => String((a as Record<string, unknown>)[column])
            .localeCompare(String((b as Record<string, unknown>)[column])));
        }
        if (this.window) out = out.slice(this.window[0], this.window[1] + 1);
      }
      const copy = out.map((row) => ({ ...row }));
      if (this.mode === "many") return { data: copy, error: null };
      if (copy.length === 0) {
        return this.mode === "one" ? { data: null, error: { message: "no rows", code: "PGRST116" } }
          : { data: null, error: null };
      }
      return { data: copy[0], error: null };
    }
    then<A, B>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
      return Promise.resolve().then(() => this.run()).then(ok, bad);
    }
  }

  const client = { from: (table: string) => {
    if (table !== "user_stores" && table !== "user_store_tombstones") {
      throw new Error(`stores fake: unexpected table ${table}`);
    }
    return new Query(table);
  } };
  return { client, rows, tombstones };
}
