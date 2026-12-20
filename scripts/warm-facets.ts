/** Resumable, service-role food-facet warmer (--commit requires accounting user id). */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import type { SupabaseClient } from "@supabase/supabase-js";
import { catalogWarmFood, type CatalogWarmRow as CatalogRow, type FacetWarmFood } from "@/lib/foods/catalog-ingredients";
import type { EnsureFacetsResult } from "@/lib/foods/facet-warm";

const CHILD_ARG = "--facet-warmer-react-server-child";
const DEFAULT_CURSOR = join(homedir(), ".cache", "meal-companion", "warm-facets-cursor.json");
const EMPTY_CURSOR: Cursor = { version: 1, catalogAfter: 0, catalogDone: false, userFoodAfter: "", userFoodsDone: false };
export type Cursor = { version: 1; catalogAfter: number; catalogDone: boolean; userFoodAfter: string; userFoodsDone: boolean };
export type Args = {
  commit: boolean; includeUserFoods: boolean; limit: number | null; pageSize: number; cursorPath: string; userId?: string;
};
type UserFoodRow = { id: string; user_id: string; name: string; brand: string | null; ingredients_text: string | null; rev: number };
type EnsureFn = (foods: readonly FacetWarmFood[],
  opts: { admin: SupabaseClient; userId?: string; dryRun: boolean }) => Promise<EnsureFacetsResult>;

export function parseArgs(argv: string[], env: Readonly<Record<string, string | undefined>> = process.env): Args {
  const val = (f: string) => { const i = argv.indexOf(f); return i < 0 ? undefined : argv[i + 1]; };
  const int = (f: string, fb: number | null) => {
    const raw = val(f); if (raw === undefined) return fb;
    const n = Number(raw); if (!Number.isInteger(n) || n <= 0) throw new Error(`${f} needs a positive integer`);
    return n;
  };
  return {
    commit: argv.includes("--commit") && !argv.includes("--dry-run"),
    includeUserFoods: argv.includes("--include-user-foods"),
    limit: int("--limit", null), pageSize: int("--page-size", 100) as number,
    cursorPath: val("--cursor") ?? DEFAULT_CURSOR,
    userId: val("--user-id") ?? env.FACET_WARM_USER_ID ?? env.SUPABASE_TEST_USER_ID,
  };
}

export function requireAccountingUser(args: Args): void {
  if (args.commit && !args.userId) throw new Error("--commit requires --user-id, FACET_WARM_USER_ID, or SUPABASE_TEST_USER_ID");
}

function readCursor(path: string): Cursor {
  if (!existsSync(path)) return { ...EMPTY_CURSOR };
  const p = JSON.parse(readFileSync(path, "utf8")) as Partial<Cursor>;
  if (p.version !== 1 || typeof p.catalogAfter !== "number" || typeof p.catalogDone !== "boolean"
    || typeof p.userFoodAfter !== "string" || typeof p.userFoodsDone !== "boolean") throw new Error(`invalid cursor: ${path}`);
  return p as Cursor;
}

function saveCursor(path: string, cursor: Cursor): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(cursor)}\n`, "utf8");
  renameSync(tmp, path);
}

async function catalogPage(admin: SupabaseClient, after: number, limit: number): Promise<CatalogRow[]> {
  const { data, error } = await admin.from("catalog_food_revisions")
    .select("id,description,brand,category,prep_state,catalog_ingredients(seq,name,raw_text),catalog_portions(seq,description,is_default)")
    .eq("is_active", true).gt("id", after).order("id", { ascending: true }).limit(limit);
  if (error) throw new Error(`catalog revision read failed: ${error.message}`);
  return (data ?? []) as unknown as CatalogRow[];
}

async function userFoodPage(admin: SupabaseClient, after: string, limit: number): Promise<UserFoodRow[]> {
  let q = admin.from("user_foods").select("id,user_id,name,brand,ingredients_text,rev")
    .is("deleted_at", null).order("id", { ascending: true }).limit(limit);
  if (after) q = q.gt("id", after);
  const { data, error } = await q;
  if (error) throw new Error(`user food read failed: ${error.message}`);
  return (data ?? []) as UserFoodRow[];
}

const userFoodInput = (r: UserFoodRow): FacetWarmFood => ({
  identity: { kind: "user_food", id: r.id, rev: r.rev },
  name: r.name, brand: r.brand, ingredientsText: r.ingredients_text, ownerUserId: r.user_id,
});

export type WarmFacetRunDeps = {
  admin: SupabaseClient; ensureFacets: EnsureFn;
  loadCatalogPage?: typeof catalogPage; loadUserFoodPage?: typeof userFoodPage;
  loadCursor?: typeof readCursor; persistCursor?: typeof saveCursor;
  log?: (message: string) => void; warn?: (message: string) => void;
};

export async function runWarmFacets(args: Args, deps: WarmFacetRunDeps) {
  requireAccountingUser(args);
  const persist = deps.persistCursor ?? saveCursor, log = deps.log ?? console.log, warn = deps.warn ?? console.warn;
  const cursor = (deps.loadCursor ?? readCursor)(args.cursorPath);
  const totals = { judged: 0, skipped: 0, unknown: 0, writes: 0, foods: 0, errors: 0 };
  let batches = 0, remaining = args.limit, paused = false;

  const drain = async <T extends { id: number | string }, K extends "catalogAfter" | "userFoodAfter">(
    doneKey: "catalogDone" | "userFoodsDone", afterKey: K,
    load: (after: Cursor[K], limit: number) => Promise<T[]>, toFood: (row: T) => FacetWarmFood,
  ) => {
    while (!cursor[doneKey] && (remaining === null || remaining > 0)) {
      const req = Math.min(args.pageSize, remaining ?? args.pageSize);
      const rows = await load(cursor[afterKey], req);
      if (!rows.length) { cursor[doneKey] = true; return; }
      const res = await deps.ensureFacets(rows.map(toFood), { admin: deps.admin, userId: args.userId, dryRun: !args.commit });
      res.batches.forEach((b, i) =>
        log(`  batch ${batches + i + 1}: ${b.foods} food(s), ${b.questions} question(s), ${b.estimatedTokens}/16000 estimated tokens`));
      batches += res.batches.length;
      for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] += res[k];
      for (const item of res.nonRetryable) warn(`  skipped ${item.foodKey}: oversized (${item.unknown} unknown facet(s))`);
      if (args.commit && res.retryableUnknown > 0) { paused = true; return; }
      cursor[afterKey] = (rows.at(-1)?.id ?? cursor[afterKey]) as Cursor[K];
      if (args.commit) persist(args.cursorPath, cursor);
      if (remaining !== null) remaining -= rows.length;
      if (rows.length < req) cursor[doneKey] = true;
    }
  };

  await drain("catalogDone", "catalogAfter", (a, l) => (deps.loadCatalogPage ?? catalogPage)(deps.admin, a, l), catalogWarmFood);
  if (args.includeUserFoods && cursor.catalogDone && !paused) {
    await drain("userFoodsDone", "userFoodAfter", (a, l) => (deps.loadUserFoodPage ?? userFoodPage)(deps.admin, a, l), userFoodInput);
  }
  if (args.commit) persist(args.cursorPath, cursor);
  log(`${args.commit ? "warm" : "dry-run"} totals: ${totals.foods} food(s), ${totals.judged} judged, `
    + `${totals.skipped} skipped, ${totals.unknown} unknown, ${totals.writes} writes, ${totals.errors} error(s)`);
  if (!args.commit) log("dry run: 0 writes; cursor unchanged");
  else if (paused) log(`paused with retryable unknowns; resume from ${args.cursorPath}`);
  else if (totals.unknown > 0) log("completed with non-retryable unknowns; cursor advanced past oversized foods");
  return { cursor, totals, paused, batches };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2).filter((a) => a !== CHILD_ARG));
  requireAccountingUser(args);
  const [{ adminClientForCli }, { ensureFacets }] = await Promise.all([import("@/lib/server/admin"), import("@/lib/foods/facet-warm")]);
  await runWarmFacets(args, { admin: adminClientForCli({ production: process.argv.includes("--production") }), ensureFacets });
}

const direct = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (direct && !process.argv.includes(CHILD_ARG)) {
  const child = spawnSync(process.execPath, [...process.execArgv, "--conditions=react-server",
    fileURLToPath(import.meta.url), CHILD_ARG, ...process.argv.slice(2)], { stdio: "inherit", env: process.env });
  if (child.error) console.error(child.error.message);
  process.exitCode = child.status ?? 1;
} else if (direct) {
  main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = 1; });
}
