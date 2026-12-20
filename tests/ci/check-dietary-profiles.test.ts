import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { runTsx, tmpWrite } from "./_helpers";
const SCRIPT = "scripts/check-dietary-profiles.ts", DOC = "docs/research/dietary-profiles.draft.json";
const brokenCopy = (edit: (p: Record<string, unknown>) => void) => {
  const doc = JSON.parse(readFileSync(DOC, "utf8")) as { profiles: Record<string, unknown>[] };
  edit(doc.profiles[0]);
  return tmpWrite("p13-profiles-", "profiles.json", JSON.stringify(doc));
};
describe(SCRIPT, () => {
  it("passes on the real doc, fails on broken refs/windows, and runs before next build", () => {
    expect(runTsx(SCRIPT, DOC).code).toBe(0);
    for (const [edit, pat] of [
      [(p: Record<string, unknown>) => { p.hard_avoid_facets = ["no_such_facet_anywhere"]; }, /no_such_facet_anywhere/],
      [(p: Record<string, unknown>) => { p.time_window = { type: "only on full moons" }; }, /time_window/],
    ] as [(p: Record<string, unknown>) => void, RegExp][]) {
      const res = runTsx(SCRIPT, brokenCopy(edit));
      expect(res.code).toBe(1); expect(res.out).toMatch(pat);
    }
    const build: string = JSON.parse(readFileSync("package.json", "utf8")).scripts.build;
    expect(build.indexOf(SCRIPT)).toBeGreaterThanOrEqual(0);
    expect(build.indexOf(SCRIPT)).toBeLessThan(build.indexOf("next build"));
  });
});
