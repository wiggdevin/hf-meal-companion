import { describe, expect, it } from "vitest";
import { checkBudget, entryFiles } from "../../scripts/bundle-budget";
import { ciWorkflow } from "./_helpers";
describe("bundle budget", () => {
  it("reads entry chunks once each, enforces budgets, and wires both Build gates", () => {
    const src = 'globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\n'
      + 'globalThis.__RSC_MANIFEST["/foods/page"] = {"entryJSFiles":{"[project]/app/layout":["a.js","b.js"],'
      + '"[project]/app/foods/page":["b.js","c.js"]}};\n';
    expect(entryFiles(src)).toEqual(["a.js", "b.js", "c.js"]);
    const budget = { firstLoadKb: 100, totalKb: 300 };
    expect(checkBudget([{ route: "/", kb: 90 }], 200, budget).ok).toBe(true);
    const over = checkBudget([{ route: "/a", kb: 50 }, { route: "/b", kb: 120 }], 310, budget);
    expect([over.ok, over.routes[0].route]).toEqual([false, "/b"]);
    expect(over.errors).toEqual(["/b: 120 KB first load, budget 100 KB", "all client chunks: 310 KB, budget 300 KB"]);
    expect(checkBudget([], 0, { firstLoadKb: 1, totalKb: 1 }).ok).toBe(false);
    const ci = ciWorkflow();
    expect(ci).toMatch(/^ {8}run: pnpm exec tsx scripts\/bundle-budget\.ts$/m);
    expect(ci).toMatch(/^ {10}node scripts\/page-gate\/gate\.mjs http:\/\/localhost:3000$/m);
  });
});
