import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = "tests/tenancy";
const GUARD = /^import\s+["']\.\/local-only["'];/;
const USES_DB = /from\s+["'](?:\.\.\/helpers\/supabase|\.\/seed|\.\/catalog|\.\/fixtures|\.\/job-fixtures|\.\/xref-fixtures)["']/;
const firstImport = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").split("\n").find((l) => l.startsWith("import ")) ?? "";

describe("every tenancy database suite imports the local-only guard first", () => {
  const suites = readdirSync(DIR).filter((f) => f.endsWith(".test.ts") && USES_DB.test(readFileSync(`${DIR}/${f}`, "utf8")));
  it("finds the database suites and checks each imports ./local-only first", () => {
    for (const s of ["table-matrix.test.ts", "policy-mutation.test.ts", "sync-internals-grants.test.ts",
      "cross-refs-enforced.test.ts", "cross-refs-owner-changes.test.ts", "same-owner-migration.test.ts"]) {
      expect(suites).toContain(s);
    }
    expect(suites.filter((f) => !GUARD.test(firstImport(readFileSync(`${DIR}/${f}`, "utf8"))))).toEqual([]);
  });
});
