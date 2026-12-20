import { execFileSync } from "node:child_process";

export const BRANCH_URL = process.env.SUPABASE_TEST_URL ?? "";
export const BRANCH_DB_URL = process.env.SUPABASE_TEST_DB_URL ?? "";
export const hasBranch = Boolean(BRANCH_URL && BRANCH_DB_URL);

export function psqlEnv(url: string, base: Partial<NodeJS.ProcessEnv> = process.env): NodeJS.ProcessEnv {
  const u = new URL(url);
  const env = { ...base } as NodeJS.ProcessEnv;
  if (u.hostname) env.PGHOST = decodeURIComponent(u.hostname);
  if (u.port) env.PGPORT = u.port;
  if (u.username) env.PGUSER = decodeURIComponent(u.username);
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const db = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (db) env.PGDATABASE = db;
  const sslmode = u.searchParams.get("sslmode");
  if (sslmode) env.PGSSLMODE = sslmode;
  return env;
}
function run(sql: string): string {
  try {
    return execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-At", "-F", "|", "-c", sql], {
      env: psqlEnv(BRANCH_DB_URL), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (e) {
    const stderr = (e as { stderr?: Buffer | string }).stderr ?? "";
    throw Object.assign(new Error(`psql failed: ${String(stderr)}`), { stderr });
  }
}
export function psql(sql: string): string {
  if (!hasBranch) throw new Error("psql() needs SUPABASE_TEST_URL and SUPABASE_TEST_DB_URL");
  return run(sql).trim();
}
export function psqlExpectError(sql: string): string {
  try { run(sql); } catch (e) { return String((e as { stderr?: Buffer | string }).stderr ?? ""); }
  throw new Error(`expected this SQL to fail: ${sql}`);
}
export function resetCatalogFixtures(foodPrefix: string, versionPrefix: string): void {
  if (!/^test-[a-z0-9-]+$/.test(foodPrefix) || !/^test-[a-z0-9-]+$/.test(versionPrefix)) {
    throw new Error("Catalog cleanup requires test fixture prefixes");
  }
  const foods = `select id from catalog_foods where source = 'off' and source_id like '${foodPrefix}%'`;
  const revs = `select id from catalog_food_revisions where catalog_food_id in (${foods})`;
  psql(`delete from food_refs where catalog_food_id in (${foods});
    delete from catalog_barcodes where catalog_food_id in (${foods});
    delete from catalog_ingredients where food_revision_id in (${revs});
    delete from catalog_portions where food_revision_id in (${revs});
    delete from catalog_food_nutrients where food_revision_id in (${revs});
    delete from catalog_food_revisions where catalog_food_id in (${foods});
    delete from catalog_foods where id in (${foods});
    delete from catalog_versions where source = 'off' and version_label like '${versionPrefix}%'
      and not exists (select 1 from catalog_food_revisions r where r.catalog_version_id = catalog_versions.id);`);
}
