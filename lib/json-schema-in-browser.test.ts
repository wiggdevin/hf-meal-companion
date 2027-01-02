/** The browser build swaps zod's JSON Schema writer for a stand-in: every check of a value must come out the same without it. */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type * as Zod from "zod";
import nextConfig from "@/next.config";
import * as standIn from "./json-schema-in-browser";

const V4 = path.resolve("node_modules/zod/v4"), read = (file: string) => readFileSync(file, "utf8");
const PARTS = ["../core/json-schema-processors", "../core/to-json-schema"];

/** The installed zod, with the stand-in where the browser build puts it, or whole. */
function load(swap: boolean): typeof Zod {
  const loaded = new Map<string, { exports: unknown }>();
  const file = (at: string): unknown => {
    const known = loaded.get(at);
    if (known) return known.exports;
    const mod = { exports: {} }; loaded.set(at, mod);
    const ask = (id: string) => (swap && PARTS.includes(id.replace(/\.cjs$/, "")) ? standIn : file(path.join(path.dirname(at), id)));
    new Function("require", "module", "exports", read(at))(ask, mod, mod.exports);
    return mod.exports;
  };
  return file(path.join(V4, "classic/external.cjs")) as typeof Zod;
}

const schemas = (z: typeof Zod) => {
  const food = z.strictObject({ id: z.string().min(1).max(8), grams: z.number().positive().max(2000).multipleOf(0.5), tags: z.array(z.enum(["a", "b"])).max(2).default([]) });
  return [food, food.partial().refine((v) => v.id !== "no", { message: "not this one", path: ["id"] }), z.iso.date(), z.iso.datetime({ offset: true }), z.uuid(), z.email(),
    z.coerce.number().int().min(0), z.union([z.literal("x"), z.null(), z.tuple([z.string(), z.number()])]), z.record(z.string().regex(/^[a-z]+$/), z.unknown()),
    z.discriminatedUnion("kind", [z.object({ kind: z.literal("food"), food }), z.object({ kind: z.literal("none") })]),
    z.preprocess((v) => (v === "" ? null : v), z.string().trim().toLowerCase().nullable().catch("caught")), z.string().optional().transform((v) => v?.length ?? 0).pipe(z.number().min(2)),
    z.lazy(() => z.array(food).nonempty()), z.date(), z.bigint().max(BigInt(5)), z.map(z.string(), z.number()), z.set(z.boolean()), z.instanceof(URL), z.nan(), z.never()];
};
const VALUES = [undefined, null, "", "x", "  Ab ", "2026-02-30", "2026-02-28", "2026-02-28T10:00:00+01:00", "11111111-2222-4333-8444-555555555555", "a@example.com", 0, 1.5, -3, NaN, true,
  BigInt(9), new Date(0), new URL("https://example.com"), [], ["x", 1], [{ id: "egg", grams: 50 }], { id: "egg", grams: 50, tags: ["a"] }, { id: "no" }, { id: "egg", grams: 0.3, more: 1 },
  { kind: "none" }, { kind: "food", food: { id: "", grams: "1" } }, { kind: "other" }, new Map([["a", 1]]), new Set([1])];

describe("zod without its JSON Schema writer", () => {
  it("only the browser build gets the stand-in, for every place in zod that asks for the writer, and it has every name", () => {
    for (const part of PARTS) expect(nextConfig.turbopack?.resolveAlias?.[`${part}.js`]).toEqual({ browser: "./lib/json-schema-in-browser.ts" });
    const files = readdirSync(path.join(V4, "classic")).filter((f) => f.endsWith(".js")).map((f) => read(path.join(V4, "classic", f)));
    const asked = files.flatMap((text) => [...text.matchAll(/^(?:im|ex)port \{([^}]+)\} from "(\.\.\/core\/[^"]*json-schema[^"]*)"/gm)].flatMap(([, names]) => names!.split(",").map((n) => n.trim())));
    const byName = files.flatMap((text) => [...text.matchAll(/\bprocessors\.(\w+)\(/g)].map(([, name]) => name!));
    expect(files.join("\n")).toContain('import * as processors from "../core/json-schema-processors.js";');
    expect([asked.sort(), byName.length > 30]).toEqual([["createStandardJSONSchemaMethod", "createToJSONSchemaMethod", "toJSONSchema"], true]);
    expect([...asked, ...byName].filter((name) => !(name in standIn))).toEqual([]);
  });

  it("gives the same answer and the same issues for every value", () => {
    const [whole, small] = [load(false), load(true)].map((z) => schemas(z).map((schema) => VALUES.map((value) => {
      const { success, data, error } = schema.safeParse(value);
      return { success, data, issues: error?.issues, text: error?.message };
    })));
    expect(small).toEqual(whole);
    expect([true, false].map((success) => whole!.flat().filter((r) => r.success === success).length > 20)).toEqual([true, true]);
  });

  it("still reads the limits of a schema", () => {
    const limits = (z: typeof Zod) => [z.string().min(2).max(9).minLength, z.string().max(9).maxLength, z.number().min(1).minValue, z.number().lt(7).maxValue, z.int().isInt, z.email().format];
    expect(limits(load(true))).toEqual(limits(load(false)));
    expect(limits(load(true))).toEqual([2, 9, 1, 7, true, "email"]);
  });

  it("says where the writer went when the phone asks for it", () => {
    const z = load(true), whole = load(false);
    for (const write of [() => z.toJSONSchema(z.string()), () => z.string().toJSONSchema()]) expect(write).toThrow("not in the browser build (lib/json-schema-in-browser.ts)");
    expect(whole.toJSONSchema(whole.string().min(2))).toMatchObject({ type: "string", minLength: 2 });
  });
});
