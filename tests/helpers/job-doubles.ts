/** Doubles for S3 job helpers: keyset listing, `job_cursors` passStore, and stateful `job_runs`. */
type Result = { data: unknown[] | null; error: unknown };
type Row = Record<string, unknown>;
type Pass = { after_key: string | null; listed: boolean; retry_keys: string[]; relist: boolean;
  done: boolean; pass_started_at: string; lease_owner: string | null; lease_until: number | null };
type JobRun = { job: string; user_id: string; run_key: string; status: string;
  started_at: string; finished_at: string | null; detail: unknown };
export function keysetListing(first: Result | (() => Result | Promise<Result>)) {
  let after: string | null = null;
  const c = { not: () => c, eq: () => c, is: () => c, lt: () => c, order: () => c, gt: (_k: string, v: string) => (after = v, c),
    range: async (): Promise<Result> => (after !== null ? { data: [], error: null } : typeof first === "function" ? first() : first) };
  return c;
}
export function noCursors() {
  const c: Row = { select: () => c, eq: () => c, update: () => c, maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [{ job: "j" }], error: null }).then(ok) };
  return c;
}
export function passStore(now: () => number = Date.now) {
  const rows = new Map<string, Pass>();
  const claim = (p: { p_job: string; p_period: string; p_owner: string; p_lease_seconds: number; p_restart: boolean }) => {
    const key = `${p.p_job}|${p.p_period}`;
    let row = rows.get(key);
    if (row && row.lease_until !== null && row.lease_until >= now()) return { data: [], error: null };
    if (!row || p.p_restart) rows.set(key, row = { after_key: null, listed: false, retry_keys: [], relist: false, done: false,
      pass_started_at: new Date(now()).toISOString(), lease_owner: null, lease_until: null });
    Object.assign(row, { lease_owner: p.p_owner, lease_until: now() + p.p_lease_seconds * 1000 });
    const { after_key, listed, retry_keys, relist, done, pass_started_at } = row;
    return { data: [{ after_key, listed, retry_keys: [...retry_keys], relist, done, pass_started_at }], error: null };
  };
  const table = () => {
    let payload: Row = {}; const f: Row = {};
    const settle = () => {
      const row = rows.get(`${f.job}|${f.period}`);
      if (!row || row.lease_owner !== f.lease_owner) return { data: [], error: null };
      return (Object.assign(row, payload, { lease_until: null }), { data: [{ job: f.job }], error: null });
    };
    const c: Row = { update: (x: Row) => (payload = x, c), eq: (k: string, v: unknown) => (f[k] = v, c), select: () => c,
      then: (ok: (v: unknown) => unknown) => Promise.resolve(settle()).then(ok) };
    return c;
  };
  return { claim, table, rows };
}
function splitOr(expr: string): string[] {
  const parts: string[] = []; let depth = 0, cur = "";
  for (const ch of expr) {
    depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
    if (ch === "," && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
  }
  return cur ? [...parts, cur] : parts;
}
export function jobRunsTable(seed: Partial<JobRun>[] = []) {
  const rows: JobRun[] = seed.map((r) => ({ job: "", user_id: "", run_key: "", status: "running",
    started_at: new Date().toISOString(), finished_at: null, detail: null, ...r }));
  const field = (row: JobRun, name: string) => (row as unknown as Row)[name];
  const clause = (c: string, row: JobRun): boolean => {
    if (c.startsWith("and(")) return splitOr(c.slice(4, -1)).every((x) => clause(x, row));
    const [name, cmp, ...rest] = c.split("."); const val = rest.join(".").replace(/^"|"$/g, "");
    if (cmp === "eq") return String(field(row, name)) === val;
    if (cmp === "lt") return Date.parse(String(field(row, name))) < Date.parse(val);
    throw new Error(`jobRunsTable: unsupported comparison ${cmp}`);
  };
  const from = () => {
    let mode: "insert" | "update" | "select" = "select";
    let payload: Row = {}; const filters: Row = {}; let orExpr: string | null = null;
    const settle = () => {
      if (mode === "insert") {
        const k = payload as Partial<JobRun>;
        if (rows.some((r) => r.job === k.job && r.user_id === k.user_id && r.run_key === k.run_key)) {
          return { data: null, error: { code: "23505", message: "duplicate key" } };
        }
        const row = { started_at: new Date().toISOString(), finished_at: null, detail: null, ...k } as JobRun;
        return (rows.push(row), { data: [{ ...row }], error: null });
      }
      const hit = rows.filter((r) => Object.entries(filters).every(([k, v]) => field(r, k) === v)
        && (orExpr === null || splitOr(orExpr).some((c) => clause(c, r))));
      if (mode === "update") hit.forEach((r) => Object.assign(r, payload));
      return { data: hit.map((r) => ({ ...r })), error: null };
    };
    const c: Row = { insert: (x: Row) => (mode = "insert", payload = x, c), update: (x: Row) => (mode = "update", payload = x, c),
      select: () => c, eq: (k: string, v: unknown) => (filters[k] = v, c), match: (m: Row) => (Object.assign(filters, m), c),
      or: (expr: string) => (orExpr = expr, c), then: (ok: (v: unknown) => unknown) => Promise.resolve(settle()).then(ok) };
    return c;
  };
  return { from, rows };
}
