import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import internal from "./rpc-internal.json";

const DIR = path.join(process.cwd(), "supabase/migrations");
const TRIGGER_FN = /create\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*\(\s*\)\s+returns\s+trigger/gi;
describe("trigger functions from W2b on are declared", () => {
  it("names every one in rpc-internal.json", () => {
    const found = readdirSync(DIR).filter((f) => f.endsWith(".sql") && f.split("_")[0] >= "20261213090000")
      .flatMap((f) => [...readFileSync(path.join(DIR, f), "utf8").matchAll(TRIGGER_FN)].map((m) => `${m[1].toLowerCase()}()`));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((sig) => !(sig in internal))).toEqual([]);
  });
});
