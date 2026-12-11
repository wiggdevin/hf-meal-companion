/**
 * An in-memory stand-in for the `user_stores` table, with the parts of the migration the routes
 * lean on: the (user_id, place_id) key, the 12-store cap trigger (message `user_stores_cap`) and
 * the `rev` bump on every update. It speaks just enough of the supabase-js query builder
 * (select, insert, upsert, update, delete, eq, order, range, single, maybeSingle).
 */
export type StoreRow = {
  user_id: string; place_id: string; name: string; lat: number | null; lon: number | null;
  aisle_order: string[] | null; suggested_order: string[] | null; suggested_at: string | null; rev: number;
};
type Result = { data: unknown; error: { message: string; code: string } | null };

export function makeStoresFake(initial: Partial<StoreRow>[] = []) {
  const rows: StoreRow[] = [];
  const insert = (value: Partial<StoreRow>): Result["error"] => {
    if (rows.some((r) => r.user_id === value.user_id && r.place_id === value.place_id)) {
      return { message: "duplicate key value violates unique constraint", code: "23505" };
    }
    if (rows.filter((r) => r.user_id === value.user_id).length >= 12) {
      return { message: "user_stores_cap", code: "P0001" };
    }
    rows.push({ lat: null, lon: null, aisle_order: null, suggested_order: null, suggested_at: null,
      rev: 1, ...value } as StoreRow);
    return null;
  };
  for (const row of initial) insert(row);

  class Query implements PromiseLike<Result> {
    private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    private payload: Partial<StoreRow>[] = [];
    private filters: [string, unknown][] = [];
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
    order(column: string) { this.sortBy.push(column); return this; }
    range(from: number, to: number) { this.window = [from, to]; return this; }
    single() { this.mode = "one"; return this; }
    maybeSingle() { this.mode = "maybe"; return this; }
    private matched() {
      return rows.filter((row) => this.filters.every(([c, v]) => (row as Record<string, unknown>)[c] === v));
    }
    private run(): Result {
      let out: StoreRow[] = [];
      if (this.op === "insert" || this.op === "upsert") {
        for (const value of this.payload) {
          if (this.op === "upsert" && this.ignoreDuplicates
            && rows.some((r) => r.user_id === value.user_id && r.place_id === value.place_id)) continue;
          const error = insert(value);
          if (error) return { data: null, error };
          out.push(rows[rows.length - 1]);
        }
      } else if (this.op === "update") {
        out = this.matched();
        for (const row of out) Object.assign(row, this.payload[0], { rev: row.rev + 1 });
      } else if (this.op === "delete") {
        for (const row of this.matched()) rows.splice(rows.indexOf(row), 1);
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
    if (table !== "user_stores") throw new Error(`stores fake: unexpected table ${table}`);
    return new Query();
  } };
  return { client, rows };
}
