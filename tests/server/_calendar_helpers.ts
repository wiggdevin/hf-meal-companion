import type { SupabaseClient } from "@supabase/supabase-js";

export type Row = Record<string, unknown>;
/** The two tables, with the filters that the code uses. A filter it does not know is an error. */
export function calendarDb() {
  const tables: Record<string, Row[]> = { oauth_states: [], calendar_connections: [] };
  let broken: string | null = null;
  const from = (name: string) => {
    const tests: ((r: Row) => boolean)[] = []; let act: () => Row[] = () => tables[name].filter(hit), kind = "select";
    const hit = (r: Row) => tests.every((t) => t(r)), run = async () => broken === `${name} ${kind}` ? { data: null, error: { code: "XX000" } } : { data: act(), error: null };
    const q = {
      select: () => q, eq: (k: string, v: unknown) => { tests[tests.length] = (r) => r[k] === v; return q; }, is: (k: string, v: null) => { tests[tests.length] = (r) => (r[k] ?? null) === v; return q; },
      gt: (k: string, v: string) => { tests[tests.length] = (r) => String(r[k]) > v; return q; },
      insert: (r: Row) => { kind = "insert"; act = () => { tables[name] = [...tables[name], { ...r }]; return []; }; return q; },
      update: (r: Row) => { kind = "update"; act = () => tables[name].filter(hit).map((o) => Object.assign(o, r)); return q; },
      upsert: (r: Row) => { kind = "upsert"; act = () => { tables[name] = [...tables[name].filter((o) => o.user_id !== r.user_id), { ...tables[name].find((o) => o.user_id === r.user_id), ...r }]; return []; }; return q; },
      delete: () => { kind = "delete"; act = () => { const gone = tables[name].filter(hit); tables[name] = tables[name].filter((r) => !hit(r)); return gone; }; return q; },
      maybeSingle: async () => { const { data, error } = await run(); return { data: data?.[0] ?? null, error }; },
      then: (done: (v: unknown) => unknown, no: (e: unknown) => unknown) => run().then(done, no),
    };
    return q;
  };
  return { tables, client: { from } as unknown as SupabaseClient, fail: (what: string | null) => { broken = what; } };
}
