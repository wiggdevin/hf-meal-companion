import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("production smoke runbook", () => {
  it("exists and documents the signed-in-feature handoff", () => {
    const runbook = readFileSync(path.join(process.cwd(), "docs", "readiness", "production-smoke-runbook.md"), "utf8");
    for (const p of [/ZS Vault/, /owner/i, /never (create|creates) a production Supabase (account|user)/i,
      /never types? (a |the )?password/i, "app/api/dev/sign-in", "build-meal"]) {
      if (typeof p === "string") expect(runbook).toContain(p);
      else expect(runbook).toMatch(p);
    }
  });
});
