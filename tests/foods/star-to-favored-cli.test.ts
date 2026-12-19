/** W13 (Sol r2 BLOCK): `scripts/star-to-favored.ts` starts cleanly under `tsx` without `server-only` errors. */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const SUPABASE_ENV = ["SUPABASE_URL", "SUPABASE_TEST_URL",
  ["SUPABASE", "SERVICE_ROLE_KEY"].join("_"), ["SUPABASE_TEST", "SERVICE_ROLE_KEY"].join("_")];
const run = (args: string[]) => {
  const env = { ...process.env }; for (const k of SUPABASE_ENV) delete env[k];
  return spawnSync("pnpm", ["exec", "tsx", "scripts/star-to-favored.ts", ...args],
    { cwd: process.cwd(), env, encoding: "utf8", timeout: 60_000 });
};

describe("scripts/star-to-favored.ts under tsx", () => {
  it("stops cleanly on missing env without server-only error and rejects unknown flags", () => {
    const missing = run([]); const out = `${missing.stdout}\n${missing.stderr}`;
    expect(out).not.toMatch(/server-only|cannot be imported from a Client Component/);
    expect(out).toContain("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set"); expect(missing.status).toBe(1);
    const bad = run(["--nope"]);
    expect(bad.stderr).toContain("unknown argument: --nope"); expect(bad.status).toBe(1);
  }, 60_000);
});
