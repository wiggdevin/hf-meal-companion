import { type DbResult, type DbRow, makeQueryBuilder } from "./_helpers";
export const deferred = <T = DbResult>() => {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((r) => { resolve = r; }), resolve };
};
export const flush = async (n = 5) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
export const rowsClient = (byTable: Record<string, DbRow[]> = {}, rpc?: () => Promise<DbResult>) => ({
  from: (t: string) => makeQueryBuilder((s) => ({
    data: s.mode === "maybeSingle" ? null : byTable[t] ?? [], error: null,
  }), t),
  ...(rpc ? { rpc } : {}),
}) as never;
