import { execFileSync } from "node:child_process";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "..", "..");
describe("the service-role key", () => {
  it("appears in exactly one source file", () => {
    const out = execFileSync(
      "git", ["grep", "-l", "SUPABASE_SERVICE_ROLE_KEY", "--", "*.ts", "*.tsx", ":!*.test.ts", ":!.env.example"],
      { cwd: REPO, encoding: "utf8" },
    );
    expect(out.split("\n").filter(Boolean).sort()).toEqual(["lib/server/admin.ts"]);
  });
});
describe("adminClientForCli", () => {
  const saved = { ...process.env };
  afterEach(() => { process.env = { ...saved }; });
  const setProd = () => Object.assign(process.env, {
    SUPABASE_URL: "https://prod.example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "prod-key",
  });
  it("prefers the branch TEST target whatever else the shell carries", async () => {
    setProd();
    Object.assign(process.env, {
      SUPABASE_TEST_URL: "https://branch.example.supabase.co", SUPABASE_TEST_SERVICE_ROLE_KEY: "branch-key",
    });
    const { adminClientForCli } = await import("./admin");
    expect((adminClientForCli() as unknown as { supabaseUrl: string }).supabaseUrl).toContain("branch.example");
  });
  it("refuses a production-only environment without --production", async () => {
    delete process.env.SUPABASE_TEST_URL; delete process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
    setProd();
    const { adminClientForCli } = await import("./admin");
    expect(() => adminClientForCli()).toThrow(/refusing to target prod\.example/);
    expect(() => adminClientForCli({ production: true })).not.toThrow();
  });
});
