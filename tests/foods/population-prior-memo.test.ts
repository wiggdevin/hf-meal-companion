import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ARTIFACT_DIR, NHANES_RULING_PATH, PRIOR_FILE } from "@/lib/foods/universe/prior";
import { priorCheckout, tempDirs } from "./_priors_helpers";

const reads = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  const wrapped = ((file: Parameters<typeof actual.readFileSync>[0], ...rest: unknown[]) => {
    reads.paths.push(String(file));
    return (actual.readFileSync as (...a: unknown[]) => unknown)(file, ...rest);
  }) as typeof actual.readFileSync;
  return { ...actual, readFileSync: wrapped, default: { ...actual, readFileSync: wrapped } };
});
const { loadAccountPrior, loadPopulationPrior } = await import("@/lib/foods/universe/artifacts");
const mkDir = tempDirs("w045-prior-"), readsUnder = (r: string) => reads.paths.filter((p) => p.startsWith(r)).length;
afterEach(() => { reads.paths.length = 0; });
describe("the memoized population prior", () => {
  it("reads once per checkout yet reacts immediately to ruling or table edits", () => {
    const r0 = priorCheckout(mkDir, true), first = loadPopulationPrior(r0), after = readsUnder(r0);
    expect([first.status, after > 0, loadPopulationPrior(r0) === first]).toEqual(["loaded", true, true]);
    expect(loadAccountPrior({ countryCode: "US", sex: "female", birthYear: 1990 }, "2026-10-17", r0).prior).toBe(first);
    expect(readsUnder(r0)).toBe(after);
    const r1 = priorCheckout(mkDir, true);
    expect(loadPopulationPrior(r1).status).toBe("loaded");
    writeFileSync(path.join(r1, NHANES_RULING_PATH), `${readFileSync(NHANES_RULING_PATH, "utf8")}\nRefused.\n`);
    expect(loadPopulationPrior(r1)).toEqual({ status: "neutral", reason: "ruling_changed" });
    rmSync(path.join(r1, NHANES_RULING_PATH));
    expect(loadPopulationPrior(r1)).toEqual({ status: "neutral", reason: "ruling_missing" });
    const r2 = priorCheckout(mkDir, true);
    expect(loadPopulationPrior(r2).status).toBe("loaded");
    writeFileSync(path.join(r2, ARTIFACT_DIR, PRIOR_FILE), "[]");
    expect(loadPopulationPrior(r2)).toEqual({ status: "neutral", reason: "artifact_invalid" });
  });
});
