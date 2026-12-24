/** In-memory multi-schema Supabase fake DB + NextRequest builder for tenancy route tests. */
import { NextRequest } from "next/server";

export type Row = Record<string, unknown>;
type Filter =
  | { kind: "eq" | "neq" | "is" | "gte" | "lte"; col: string; val: unknown }
  | { kind: "in"; col: string; val: unknown[] }
  | { kind: "or"; expr: string };

function splitTopCommas(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

function evalCond(row: Row, expr: string): boolean {
  if (expr.startsWith("and(") && expr.endsWith(")")) {
    return splitTopCommas(expr.slice(4, -1)).every((sub) => evalCond(row, sub));
  }
  const m = /^([^.]+)\.eq\.(.*)$/.exec(expr);
  return m ? String(row[m[1]]) === m[2] : false;
}

function matchFilters(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (f.kind === "or") return splitTopCommas(f.expr).some((b) => evalCond(row, b));
    const v = row[f.col];
    if (f.kind === "eq") return v === f.val;
    if (f.kind === "neq") return v !== f.val;
    if (f.kind === "in") return f.val.includes(v);
    if (f.kind === "is") return f.val === null ? v === null || v === undefined : v === f.val;
    return f.kind === "gte" ? String(v ?? "") >= String(f.val) : String(v ?? "") <= String(f.val);
  });
}

export function createMockDb(
  initial: Record<string, Row[]> = {},
  opts: { autoIdTables?: string[]; logEntryItems?: boolean; missingMsg?: string } = {},
) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(initial).map(([k, v]) => [k, v.map((r) => ({ ...r }))]),
  );
  const autoIds = new Set(opts.autoIdTables ?? []);
  const storageFiles = new Map<string, string>();
  const removedPaths: string[] = [];
  const signedUrlCalls: string[] = [];

  const makeBuilder = (schema: string, table: string) => {
    const key = `${schema}.${table}`;
    const filters: Filter[] = [];
    let mode: "select" | "insert" | "upsert" | "update" | "delete" = "select";
    let payload: unknown = null;
    let onConflict = "";
    let orderBy: [string, boolean] | null = null;
    let limitN: number | null = null;
    let rangeBounds: [number, number] | null = null;

    const run = async (single: "many" | "single" | "maybe") => {
      const store = tables[key] ?? (tables[key] = []);
      const now = () => new Date().toISOString();
      let out: Row[] = [];
      if (mode === "select") {
        out = store.filter((r) => matchFilters(r, filters)).map((r) => ({ ...r }));
        if (opts.logEntryItems && key === "public.log_entries") {
          const items = tables["public.log_items"] ?? [];
          for (const row of out) row.log_items = items.filter((li) => li.log_entry_id === row.id);
        }
      } else if (mode === "insert") {
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          const next: Row = { created_at: now(), updated_at: now(), ...((item ?? {}) as Row) };
          if (!next.id && autoIds.has(key)) next.id = crypto.randomUUID();
          store.push(next);
          out.push({ ...next });
        }
      } else if (mode === "upsert") {
        const cols = onConflict ? onConflict.split(",").map((s) => s.trim()) : ["id"];
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          const obj = (item ?? {}) as Row;
          const idx = store.findIndex((r) => cols.every((c) => r[c] === obj[c]));
          if (idx >= 0) {
            store[idx] = { ...store[idx], ...obj };
            out.push({ ...store[idx] });
          } else {
            const next: Row = { created_at: now(), updated_at: now(), ...obj };
            store.push(next);
            out.push({ ...next });
          }
        }
      } else if (mode === "update") {
        const patch = (payload ?? {}) as Row;
        for (let i = 0; i < store.length; i += 1) {
          if (matchFilters(store[i], filters)) {
            store[i] = { ...store[i], ...patch };
            out.push({ ...store[i] });
          }
        }
      } else {
        const kept: Row[] = [];
        for (const r of store) {
          if (matchFilters(r, filters)) out.push({ ...r });
          else kept.push(r);
        }
        tables[key] = kept;
      }
      if (orderBy) {
        const [col, asc] = orderBy;
        out.sort((a, b) => (asc ? 1 : -1) * String(a[col] ?? "").localeCompare(String(b[col] ?? "")));
      }
      if (rangeBounds) out = out.slice(rangeBounds[0], rangeBounds[1] + 1);
      else if (limitN !== null) out = out.slice(0, limitN);
      if (single === "single") {
        return out[0] ? { data: out[0], error: null } : { data: null, error: { message: opts.missingMsg ?? "Row not found" } };
      }
      return single === "maybe" ? { data: out[0] ?? null, error: null } : { data: out, error: null };
    };

    const b: Record<string, unknown> = {
      select: () => b,
      insert: (v: unknown) => { mode = "insert"; payload = v; return b; },
      upsert: (v: unknown, o?: { onConflict?: string }) => {
        mode = "upsert"; payload = v; onConflict = o?.onConflict ?? ""; return b;
      },
      update: (v: unknown) => { mode = "update"; payload = v; return b; },
      delete: () => { mode = "delete"; return b; },
      or: (expr: string) => { filters.push({ kind: "or", expr }); return b; },
      order: (col: string, o?: { ascending?: boolean }) => { orderBy = [col, o?.ascending !== false]; return b; },
      limit: (n: number) => { limitN = n; return b; },
      range: (from: number, to: number) => { rangeBounds = [from, to]; return b; },
      maybeSingle: () => run("maybe"),
      single: () => run("single"),
      then: (ok: (v: unknown) => unknown, fail?: (e: unknown) => unknown) => run("many").then(ok, fail),
    };
    for (const kind of ["eq", "neq", "in", "is", "gte", "lte"] as const) {
      b[kind] = (col: string, val: unknown) => { filters.push({ kind, col, val } as Filter); return b; };
    }
    return b;
  };

  const client = {
    schema: (name: string) => ({ from: (t: string) => makeBuilder(name, t) }),
    from: (t: string) => makeBuilder("public", t),
    storage: {
      from: () => ({
        createSignedUploadUrl: async (p: string) => ({
          data: { signedUrl: `https://signed.local/upload/${p}`, token: "tok" }, error: null,
        }),
        createSignedUrl: async (p: string, ttl: number) => {
          signedUrlCalls.push(p);
          return { data: { signedUrl: `https://signed.local/read/${p}?ttl=${ttl}` }, error: null };
        },
        list: async (folder: string, o?: { search?: string }) => ({
          data: [...storageFiles.keys()].flatMap((fp) => {
            const slash = fp.lastIndexOf("/");
            const [dir, name] = slash >= 0 ? [fp.slice(0, slash), fp.slice(slash + 1)] : ["", fp];
            return dir === folder && (!o?.search || name.includes(o.search)) ? [{ name }] : [];
          }),
          error: null,
        }),
        download: async (p: string) => {
          const content = storageFiles.get(p);
          return content ? { data: new Blob([Buffer.from(content, "base64")]), error: null }
            : { data: null, error: { message: "Not found" } };
        },
        move: async (from: string, to: string) => {
          const content = storageFiles.get(from);
          if (content === undefined) return { data: null, error: { message: "Object not found" } };
          storageFiles.delete(from); storageFiles.set(to, content);
          return { data: { message: "Successfully moved" }, error: null };
        },
        upload: async (path: string, body: Uint8Array) => {
          storageFiles.set(path, Buffer.from(body).toString("base64"));
          return { data: { path }, error: null };
        },
        remove: async (paths: string[]) => {
          for (const p of paths) { removedPaths.push(p); storageFiles.delete(p); }
          return { data: [], error: null };
        },
      }),
    },
  };
  return { tables, storageFiles, removedPaths, signedUrlCalls, client };
}

export const makeNextReq = (url: string, method = "GET", body?: unknown, headers?: Record<string, string>) =>
  new NextRequest(url, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(headers ?? {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

export const SOCIAL_IDS = {
  A: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  C: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", PROF_A: "11111111-1111-4111-8111-111111111111",
  PROF_B: "22222222-2222-4222-8222-222222222222",
} as const;
export const socialReq = (path: string, method = "GET", body?: unknown) =>
  makeNextReq(`http://localhost/api/social${path}`, method, body);
export const socialAcct = (user_id: string, public_profile_id: string, adult_birth_date: string, tribe: string): Row => ({
  user_id, public_profile_id, adult_verified: true, adult_birth_date,
  adult_verified_at: "2026-12-01T00:00:00Z", tribe, social_opted_in: true, updated_at: "2026-12-01T00:00:00Z",
});
export const socialProf = (
  public_profile_id: string, user_id: string, handle: string, display_name: string, tribe: string, city: string, bio = "",
): Row => ({ public_profile_id, user_id, handle, display_name, bio, avatar_path: null, tribe, city, is_adult: true, is_active: true });
export const expectAuthUser = async (
  req: Request, mode: "unauth" | "mismatch" | "userA" | "userB" | "minorC", client: unknown,
  HttpError: new (s: number, c: string, m: string) => Error,
) => {
  if (mode === "unauth") throw new HttpError(401, "unauthorized", "Sign in required.");
  if (mode === "mismatch" || req.headers.get("x-smc-account") === "wrong-account") {
    throw new HttpError(409, "account_mismatch", "Account mismatch.");
  }
  return { userId: mode === "userB" ? SOCIAL_IDS.B : mode === "minorC" ? SOCIAL_IDS.C : SOCIAL_IDS.A, client };
};
