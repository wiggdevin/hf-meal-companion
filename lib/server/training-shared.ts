import { z } from "zod";
import { HttpError } from "@/lib/server/auth";

const MISSING_TABLE = ["42P01", "PGRST205"], MISSING_SCHEMA = [...MISSING_TABLE, "42883", "PGRST202"];
type DbError = { code?: string; message?: string };
export const isMissingSchema = (code?: string, includeRpc = false) => (includeRpc ? MISSING_SCHEMA : MISSING_TABLE).includes(code ?? "");
/** Maps missing-migration DB/RPC codes to 503; other errors throw plain Error. */
export function failDb(what: string, error: DbError, unavailableMsg: string, includeRpc = false): never {
  if (isMissingSchema(error.code, includeRpc)) throw new HttpError(503, "unavailable", unavailableMsg);
  throw new Error(`${what}: ${error.message ?? "unknown"}`);
}
export function ok<T>(res: { data: T; error: DbError | null }, what: string, unavailableMsg: string, includeRpc = false): T {
  if (res.error) failDb(what, res.error, unavailableMsg, includeRpc);
  return res.data;
}
export const finiteNum = (v: number | string | null) => (v !== null && Number.isFinite(Number(v)) ? Number(v) : null);
export const toIso = (v: string) => new Date(v).toISOString();
/** Rejects NUL bytes and unpaired UTF-16 surrogates rejected by Postgres text columns. */
export const safeText = (msg = "unsupported character") => z.string().refine((v) => !/[\0\p{Cs}]/u.test(v), msg);
export const lowerUuidSchema = z.uuid().transform((v) => v.toLowerCase());
/** Logs failing schema paths only — never stored values or route coordinates. */
export const logUnreadable = (label: string, idKey: string, id: unknown, issues: readonly { path: PropertyKey[] }[]) =>
  console.error(`${label} row unreadable:`, JSON.stringify({ [idKey]: typeof id === "string" ? id : null, at: issues.slice(0, 5).map((i) => i.path.join(".")) }));
