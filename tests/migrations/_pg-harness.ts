/**
 * Shared throwaway-Postgres harness for tests/migrations/* (never connects to Supabase).
 * Needs PG_BIN (default Homebrew postgresql@16); suites skip when initdb or psql is absent.
 */
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const PG_BIN = process.env.PG_BIN ?? "/opt/homebrew/opt/postgresql@16/bin";
export const hasPg = (bin = PG_BIN) => existsSync(path.join(bin, "initdb")) && existsSync(path.join(bin, "psql"));
export const HAS_PG = hasPg();
/** C locale avoids macOS UTF-8 multithreaded postmaster startup exits. */
export const PG_ENV = { ...process.env, LC_ALL: "C", LANG: "C" };
export const pgBin = (name: string) => path.join(PG_BIN, name);
export const migPath = (name: string) =>
  path.isAbsolute(name) || name.includes("/") ? name : path.join(process.cwd(), "supabase/migrations", name);

export type PgResult = { out: string; err: string; ok: boolean };
export type SqlOpts = string | { user?: string; role?: string; db?: string; onErrorStop?: boolean };

export function startTempPg(prefix: string, init?: { prelude?: string; files?: readonly string[]; db?: string }) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  const dataDir = path.join(dir, "data");
  const port = 54_000 + Math.floor(Math.random() * 1_000);
  const defaultDb = init?.db ?? "postgres";

  const initRes = spawnSync(pgBin("initdb"), ["-D", dataDir, "-U", "postgres", "-A", "trust", "--no-sync"],
    { encoding: "utf8", env: PG_ENV });
  if (initRes.status !== 0) throw new Error(initRes.stderr);
  const startRes = spawnSync(pgBin("pg_ctl"), ["-D", dataDir, "-l", path.join(dir, "log"),
    "-o", `-k ${dir} -p ${port} -c listen_addresses=''`, "-w", "start"], { encoding: "utf8", env: PG_ENV });
  if (startRes.status !== 0) throw new Error(startRes.stderr + readFileSync(path.join(dir, "log"), "utf8"));

  const baseArgs = (db = defaultDb) => ["-h", dir, "-p", String(port), "-U", "postgres", "-d", db, "-X", "-q"];
  const psql = (args: string[], db = defaultDb): PgResult => {
    const r = spawnSync(pgBin("psql"), [...baseArgs(db), "-At", "-v", "ON_ERROR_STOP=1", ...args],
      { encoding: "utf8", env: PG_ENV });
    return { out: r.stdout.trim(), err: r.stderr.trim(), ok: r.status === 0 };
  };
  const applyFile = (file: string, db = defaultDb): PgResult => {
    const full = migPath(file);
    const r = spawnSync(pgBin("psql"), [...baseArgs(db), "-1", "-v", "ON_ERROR_STOP=1", "-f", full],
      { encoding: "utf8", env: PG_ENV });
    return { out: r.stdout.trim(), err: r.stderr.trim(), ok: r.status === 0 };
  };
  const mustApply = (file: string, db = defaultDb): void => {
    const r = applyFile(file, db);
    if (!r.ok) throw new Error(`${file}: ${r.err}`);
  };
  const sql = (text: string, opts?: SqlOpts): PgResult => {
    const o = typeof opts === "string" ? { user: opts } : opts ?? {};
    const prefixSql = o.user
      ? `begin; set local role ${o.role ?? "authenticated"}; set local request.jwt.claim.sub = '${o.user}';\n`
      : o.role ? `begin; set local role ${o.role};\n` : "";
    const wrapped = prefixSql ? `${prefixSql}${text};\ncommit;` : text;
    const stopFlag = o.onErrorStop === false ? [] : ["-v", "ON_ERROR_STOP=1"];
    const r = spawnSync(pgBin("psql"), [...baseArgs(o.db ?? defaultDb), "-At", ...stopFlag, "-c", wrapped],
      { encoding: "utf8", env: PG_ENV });
    return { out: r.stdout.trim(), err: r.stderr.trim(), ok: r.status === 0 };
  };
  const must = (text: string, opts?: SqlOpts): string => {
    const r = sql(text, opts);
    if (!r.ok) throw new Error(r.err);
    return r.out;
  };
  const createDb = (name: string) => must(`create database ${name}`);
  const spawnPsql = (text: string, db = defaultDb): ChildProcessWithoutNullStreams =>
    spawn(pgBin("psql"), [...baseArgs(db), "-At", "-c", text], { env: PG_ENV });
  const stop = () => {
    spawnSync(pgBin("pg_ctl"), ["-D", dataDir, "-m", "immediate", "stop"]);
    rmSync(dir, { recursive: true, force: true });
  };

  if (init?.prelude) {
    const pf = path.join(dir, "prelude.sql");
    writeFileSync(pf, init.prelude);
    mustApply(pf);
  }
  for (const f of init?.files ?? []) mustApply(f);

  return { dir, dataDir, port, psql, sql, must, applyFile, mustApply, createDb, spawnPsql, stop };
}

export type TempPg = ReturnType<typeof startTempPg>;
