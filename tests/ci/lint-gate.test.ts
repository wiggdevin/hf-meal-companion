import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("lint CI gate", () => {
  it("enforces zero warnings", () => {
    const pkg = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8"));
    expect(pkg.scripts.lint).toMatch(/--max-warnings[= ]0\b/);
  });
});
