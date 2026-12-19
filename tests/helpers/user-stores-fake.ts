/** In-memory stand-in for `user_stores` and `user_store_tombstones` (cap=12, rev bump, tombstones). */
export type StoreRow = { user_id: string; place_id: string; name: string; lat: number | null; lon: number | null;
  aisle_order: string[] | null; suggested_order: string[] | null; suggested_at: string | null; rev: number };
type Tombstone = { user_id: string; place_id: string; rev: number };
type Result = { data: unknown; error: { message: string; code: string } | null };
export function makeStoresFake(initial: Partial<StoreRow>[] = []) {
  const [rows, tombstones]: [StoreRow[], Tombstone[]] = [[], []]; let tick = 0;
  const stamp = () => `2026-12-11T10:00:00.${String(++tick).padStart(6, "0")}+00:00`;
  const same = (r: Tombstone, v: Partial<StoreRow>) => r.user_id === v.user_id && r.place_id === v.place_id;
  const insert = (v: Partial<StoreRow>): Result["error"] => {
    if (rows.some((r) => same(r, v))) return { message: "duplicate key value violates unique constraint", code: "23505" };
    if (rows.filter((r) => r.user_id === v.user_id).length >= 12) return { message: "user_stores_cap", code: "P0001" };
    const prior = tombstones.findIndex((t) => same(t, v));
    const rev = Math.max(v.rev ?? 1, prior < 0 ? 1 : tombstones.splice(prior, 1)[0].rev + 1);
    rows.push({ lat: null, lon: null, aisle_order: null, suggested_order: null, suggested_at: null, ...v, rev } as StoreRow);
    return null;
  };
  initial.forEach(insert);
  class Query implements PromiseLike<Result> {
    private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    private payload: Partial<StoreRow>[] = []; private filters: [string, unknown][] = []; private members: [string, unknown[]][] = [];
    private ignoreDuplicates = false; private sortBy: string[] = []; private window: [number, number] | null = null;
    private mode: "many" | "one" | "maybe" = "many";
    constructor(private readonly table: "user_stores" | "user_store_tombstones") {}
    select = () => this;
    insert = (v: Partial<StoreRow> | Partial<StoreRow>[]) => (this.op = "insert", this.payload = Array.isArray(v) ? v : [v], this);
    upsert = (v: Partial<StoreRow>[], o: { ignoreDuplicates?: boolean } = {}) =>
      (this.op = "upsert", this.payload = v, this.ignoreDuplicates = o.ignoreDuplicates === true, this);
    update = (v: Partial<StoreRow>) => (this.op = "update", this.payload = [v], this); delete = () => (this.op = "delete", this);
    eq = (c: string, v: unknown) => (this.filters.push([c, v]), this);
    in = (c: string, vs: unknown[]) => (this.members.push([c, vs]), this);
    order = (c: string) => (this.sortBy.push(c), this); range = (a: number, b: number) => (this.window = [a, b], this);
    single = () => (this.mode = "one", this); maybeSingle = () => (this.mode = "maybe", this);
    private matched = (): StoreRow[] => (this.table === "user_stores" ? rows : tombstones as Record<string, unknown>[])
      .filter((r) => this.filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v)
        && this.members.every(([c, vs]) => vs.includes((r as Record<string, unknown>)[c]))) as StoreRow[];
    private run(): Result {
      if (this.table === "user_store_tombstones") return { data: this.matched().map((r) => ({ ...r })), error: null };
      let out: StoreRow[] = [];
      if (this.op === "insert" || this.op === "upsert") {
        for (const v of this.payload) {
          if (this.op === "upsert" && this.ignoreDuplicates && rows.some((r) => same(r, v))) continue;
          const error = insert(v); if (error) return { data: null, error };
          out.push(rows[rows.length - 1]);
        }
      } else if (this.op === "update") {
        for (const row of (out = this.matched())) {
          const { suggested_order: prevOrder, suggested_at: prevAt } = row;
          Object.assign(row, this.payload[0], { rev: row.rev + 1 });
          if (row.suggested_order !== null && (row.suggested_order.join() !== prevOrder?.join() || row.suggested_at !== prevAt)) {
            row.suggested_at = stamp();
          }
        }
      } else if (this.op === "delete") {
        for (const row of this.matched()) {
          rows.splice(rows.indexOf(row), 1); const old = tombstones.find((t) => same(t, row));
          if (old) old.rev = Math.max(old.rev, row.rev);
          else tombstones.push({ user_id: row.user_id, place_id: row.place_id, rev: row.rev });
        }
      } else {
        out = this.matched(); const key = (r: StoreRow, c: string) => String((r as Record<string, unknown>)[c]);
        for (const col of [...this.sortBy].reverse()) out = [...out].sort((a, b) => key(a, col).localeCompare(key(b, col)));
        if (this.window) out = out.slice(this.window[0], this.window[1] + 1);
      }
      const copy = out.map((r) => ({ ...r }));
      if (this.mode === "many") return { data: copy, error: null };
      return copy.length ? { data: copy[0], error: null }
        : { data: null, error: this.mode === "one" ? { message: "no rows", code: "PGRST116" } : null };
    }
    then<A, B>(ok?: ((v: Result) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
      return Promise.resolve().then(() => this.run()).then(ok, bad);
    }
  }
  const client = { from: (t: string) => {
    if (t !== "user_stores" && t !== "user_store_tombstones") throw new Error(`stores fake: unexpected table ${t}`);
    return new Query(t);
  } };
  return { client, rows, tombstones };
}
