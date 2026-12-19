/** Shared SQL-file readers for tests/migrations/* (never touches a database). */
import { readFileSync } from "node:fs";
import path from "node:path";

export const readRepo = (rel: string): string => readFileSync(path.join(process.cwd(), rel), "utf8");
export const readMig = (name: string): string =>
  readRepo(name.includes("/") ? name : `supabase/migrations/${name}`);
export const readDown = (name: string): string => {
  if (name.includes("/")) return readRepo(name);
  const down = name.endsWith(".down.sql") ? name : name.replace(/\.sql$/, ".down.sql");
  return readRepo(`supabase/migrations/down/${down}`);
};
export const migPair = (name: string): [string, string] => [readMig(name), readDown(name)];
/** Drops full-line `--` comments while keeping inline text. */
export const sqlCode = (sql: string): string =>
  sql.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
/** Strips `--` to end of line on every line. */
export const stripComments = (sql: string): string => sql.replace(/--.*$/gm, "");
