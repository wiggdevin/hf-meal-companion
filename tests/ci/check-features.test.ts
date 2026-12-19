import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runTsx, tmpWrite } from "./_helpers";
const SCRIPT = "scripts/check-features.ts", MISSING = " v2 §1 — missing: all of it ";
const EXTS = ["js", "jsx", "mjs", "cjs", "css", "svg", "json", "yml", "yaml", "ts", "tsx", "sql", "py", "md", "sh"];
const seed = (edit: (cells: string[]) => void) => {
  const rows = readFileSync("docs/features.md", "utf8").split("\n");
  const i = rows.findIndex((r) => r.startsWith("| F-")), cells = rows[i].split("|");
  edit(cells); rows[i] = cells.join("|");
  return tmpWrite("t9-features-", "features.md", rows.join("\n"));
};
describe(SCRIPT, () => {
  it("passes on docs/features.md and catches seeded lies across cells and cases", () => {
    expect(runTsx(SCRIPT, "docs/features.md").code).toBe(0);
    const rows = readFileSync("docs/features.md", "utf8").split("\n");
    const i = rows.findIndex((r) => r.startsWith("| F-") && r.includes("| exists |") && /`[\w./-]+\.tsx?`/.test(r.split("|")[6] ?? ""));
    expect(i).toBeGreaterThan(-1); rows[i] = rows[i].replace("| exists |", "| planned |");
    const flipped = runTsx(SCRIPT, tmpWrite("t9-features-", "features.md", rows.join("\n")));
    expect([flipped.code, flipped.out.includes('reads "planned" but')]).toEqual([1, true]);
    for (const [patch, code, msg] of [
      [{ 5: " planned ", 3: " Allegedly in `lib/units.ts`. " }, 1, "`lib/units.ts` exists"],
      [{ 5: " planned ", 3: " Nothing with `lib` or `scripts`. ", 6: MISSING }, 0, null],
      [{ 5: " planned ", 6: MISSING, 7: " Maybe `lib/units.ts`. " }, 1, "`lib/units.ts` exists"],
      [{ 5: " exists ", 7: " In `tests/there-is-no-such-suite.test.ts`. " }, 1, "`tests/there-is-no-such-suite.test.ts` does not"],
      [{ 5: " planned ", 6: MISSING, 3: " Maybe `@/lib/units.ts`. " }, 1, null],
      [{ 5: " exists ", 3: " Built in `@/lib/there-is-no-such-module.ts`. " }, 1, null],
      [{ 5: " Planned ", 6: MISSING, 3: " Allegedly `lib/units.ts`. " }, 1, "`lib/units.ts` exists"],
      [{ 5: " exists ", 3: " Built in `lib/there-is-no-such-module.ts`. " }, 1, "`lib/there-is-no-such-module.ts` does not"],
    ] as [Record<number, string>, number, string | null][]) {
      const res = runTsx(SCRIPT, seed((c) => { for (const [k, v] of Object.entries(patch)) c[Number(k)] = v; }));
      expect(res.code).toBe(code); if (msg) expect(res.out).toContain(msg);
    }
  }, 60_000);
  it("sees shipped extensions and docs/architecture.md paths", () => {
    for (const ext of EXTS) {
      const f = seed((c) => { c[5] = " exists "; c[3] = ` Built in \`lib/there-is-no-such-module.${ext}\`. `; });
      expect(runTsx(SCRIPT, f).code, ext).toBe(1);
    }
    expect(runTsx(SCRIPT).code).toBe(0);
    const arch = readFileSync("docs/architecture.md", "utf8") + "\nBuilt in `lib/there-is-no-such-module.ts`.\n";
    const res = runTsx(SCRIPT, "--architecture", tmpWrite("w131-arch-", "architecture.md", arch));
    expect([res.code, res.out.includes("`lib/there-is-no-such-module.ts` but it does not exist")]).toEqual([1, true]);
  }, 120_000);
});
