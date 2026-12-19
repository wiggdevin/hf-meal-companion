/** Every migration version is a unique 14-digit stamp, and every down matches an up file. */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(process.cwd(), "supabase", "migrations");
const up = readdirSync(dir).filter((name) => name.endsWith(".sql"));

describe("migration versions", () => {
  it("are unique 14-digit stamps with matching down files", () => {
    const versions = up.map((n) => n.split("_")[0]);
    expect(versions.filter((v, i) => versions.indexOf(v) !== i)).toEqual([]);
    expect(up.filter((n) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(n))).toEqual([]);
    const upNames = new Set(up.map((n) => n.replace(/\.sql$/, "")));
    const down = readdirSync(join(dir, "down")).filter((n) => n.endsWith(".down.sql"));
    expect(down.filter((n) => !upNames.has(n.replace(/\.down\.sql$/, "")))).toEqual([]);
  });
});
