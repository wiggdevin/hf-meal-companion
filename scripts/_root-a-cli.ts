import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import { chunk, MAX_PAGES } from "@/lib/server/paged-read";

export const PRODUCTION_REF = "fivatgdpuenszxxnijpc";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const mdTable = (cols: string[], rows: unknown[][]): string[] => [
  `| ${cols.join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`),
];

export function runCli(metaUrl: string, fn: (argv: string[]) => Promise<unknown> | unknown): void {
  if (!process.argv[1] || path.resolve(process.argv[1]) !== fileURLToPath(metaUrl)) return;
  Promise.resolve().then(() => fn(process.argv.slice(2)))
    .then((code) => { if (typeof code === "number") process.exitCode = code; })
    .catch((e: unknown) => { console.error(errMsg(e)); process.exitCode = 1; });
}

export function runReactServerChild(metaUrl: string, childArg: string, extra: readonly string[] = [], fmt = errMsg): boolean {
  if (process.argv.includes(childArg)) return false;
  const cmd = [...process.execArgv, "--conditions=react-server", fileURLToPath(metaUrl), childArg, ...extra];
  const child = spawnSync(process.execPath, cmd, { stdio: "inherit", env: process.env });
  if (child.error) console.error(fmt(child.error));
  process.exitCode = child.status ?? 1;
  return true;
}

export function flagValue(argv: readonly string[], flag: string, required = false): string | undefined {
  const i = argv.indexOf(flag);
  const val = i >= 0 ? argv[i + 1] : undefined;
  if (val && !val.startsWith("--")) return val;
  if (i >= 0 && required) throw new Error(`${flag} needs a value`);
  return undefined;
}

export function projectRef(url: string | undefined): string | null {
  try {
    const host = new URL(url ?? "").hostname;
    if (["127.0.0.1", "localhost", "[::1]"].includes(host)) return "local";
    const ref = host.split(".")[0];
    return /^[a-z0-9]{15,30}$/.test(ref) ? ref : null;
  } catch { return null; }
}

export function assertWriteTarget(argv: readonly string[], url: string | undefined, opts?: {
  writeFlag?: string; label?: string; writes?: boolean; optInMsg?: string;
}): void {
  const ref = projectRef(url);
  const [prod, optIn] = [ref === PRODUCTION_REF, argv.includes("--production")];
  const [flag, prefix] = [opts?.writeFlag ?? "--fix", opts?.label ?? `${opts?.writeFlag ?? "--fix"} `];
  const writes = opts?.writes ?? argv.includes(flag);
  if (!opts && argv.includes("--branch-check") && prod) throw new Error(`--branch-check refuses production project ${PRODUCTION_REF}`);
  if (optIn && !writes) throw new Error(opts?.optInMsg ?? `--production only applies together with ${flag}`);
  if (optIn && !prod) throw new Error(`--production given, but SUPABASE_URL is not production project ${PRODUCTION_REF}`);
  if (!writes) return;
  if (ref === null) throw new Error(`${prefix}refuses: cannot identify the Supabase project from SUPABASE_URL`);
  if (prod && !optIn) throw new Error(`${prefix}refuses production project ${PRODUCTION_REF} without --production`);
}

export function parseRepairArgs(argv: readonly string[], extra: readonly string[] = []) {
  let userId: string | undefined;
  const [flags, allowed] = [new Set<string>(), new Set(["--fix", "--production", ...extra])];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--user-id") {
      userId = argv[++i];
      if (!userId || !UUID_RE.test(userId)) throw new Error("--user-id needs a uuid");
    } else if (allowed.has(argv[i])) flags.add(argv[i]);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return { userId, fix: flags.has("--fix"), production: flags.has("--production"), flags };
}

export async function readAllPages<T>(
  size: number, load: (f: number, t: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  limit: number | null = null,
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const { data, error } = await load(i * size, (i + 1) * size - 1);
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < size || (limit !== null && out.length >= limit)) return limit === null ? out : out.slice(0, limit);
  }
  throw new Error(`readAllPages: exceeded ${MAX_PAGES} pages`);
}

export async function readChunks<K, T>(
  items: readonly K[], size: number, label: string,
  load: (ids: K[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const out: T[] = [];
  for (const ids of chunk(items, size)) {
    const { data, error } = await load(ids);
    if (error) throw new Error(`${label} read failed: ${error.message}`);
    out.push(...(data ?? []));
  }
  return out;
}

export async function applySyncOp(
  admin: SupabaseClient, userId: string,
  op: { entity: string; entity_id: string; base_rev: number; payload: Record<string, unknown> }, label: string,
): Promise<void> {
  const { data, error } = await admin.rpc("apply_sync_op", {
    p_user_id: userId, p_op: { op_id: crypto.randomUUID(), kind: "update", client_ts: new Date().toISOString(), ...op },
  });
  const status = (data as { status?: string } | null)?.status;
  if (error || status !== "applied") throw new Error(`${label} refused: ${error?.message ?? status ?? "no answer"}`);
}
