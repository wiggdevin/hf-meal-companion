import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { runInThisContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

const LOADER = "./scripts/build/pack-food-db.cjs";
const pack = createRequire(path.resolve("package.json"))(LOADER) as (source: string) => string;
const source = readFileSync("lib/food-db.json", "utf8");
/** What the phone gets from the packed module. */
const load = (code: string) => runInThisContext(`(() => { ${code.replace("export default ", "return ")} })()`) as unknown[];
const gz = (text: string) => gzipSync(text).length;

describe("the packed food table", () => {
  it("gives the phone every food of the JSON, without the old flags", () => {
    const foods = (JSON.parse(source) as Record<string, unknown>[]).map(({ flags: _flags, ...food }) => food);
    expect(load(pack(source))).toEqual(foods);
    expect(gz(pack(source))).toBeLessThan(gz(source) * 0.8);
  });
  it("stops the build when a food would change", () => {
    const [food] = JSON.parse(source) as Record<string, unknown>[];
    const withFood = (change: object) => JSON.stringify([{ ...food, ...change }]);
    expect(load(pack(withFood({ id: "other-id" })))).toMatchObject([{ id: "other-id" }]);
    expect(() => pack(withFood({ brand: "New field" }))).toThrow("does not survive");
    expect(() => pack(withFood({ name: "Two\nlines" }))).toThrow();
    expect(() => pack(withFood({ per100g: { kcal: null, protein: 1, carbs: 1, fat: 1, fiber: 1 } }))).toThrow("does not survive");
  });
  it("tells the bundler to build the table again when the loader changes", () => {
    const files: string[] = [];
    pack.call({ addDependency: (file: string) => { files.splice(0, 0, file); } }, source);
    expect(files).toEqual([path.resolve(LOADER)]);
  });
  it("is wired for the browser build only", () => {
    expect(nextConfig.turbopack?.rules?.["**/lib/food-db.json"]).toEqual({ condition: "browser", loaders: [LOADER], as: "*.js" });
  });
});
