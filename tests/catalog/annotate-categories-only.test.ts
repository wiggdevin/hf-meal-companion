import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";

const row = (id: number, description: string, stored: string[] | null) => ({ id, catalog_food_id: id, description, brand: null, category: null,
  prep_state: null, policy_categories: stored, catalog_foods: { source: "fdc_sr" }, catalog_ingredients: [], catalog_portions: [] });
const ROWS = [row(1, "Peas, dried", []), row(2, "Green peas, raw", []), row(3, "Lentils, raw", ["beans"]),
  row(4, "Pasta salad with dried peas", null), row(5, "Green peas, raw", ["onion_garlic"])];
const seen: string[] = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (part) => { body += part; }).on("end", () => {
    const url = new URL(req.url ?? "", "http://local");
    seen.push([req.method, url.pathname, url.searchParams.get("id"), body].filter(Boolean).join(" "));
    res.setHeader("content-type", "application/json").end(req.method === "GET" ? JSON.stringify(ROWS) : "");
  });
});
beforeAll(() => new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); }));
afterAll(() => new Promise<void>((done) => { server.close(() => done()); }));

const run = (...flags: string[]) => new Promise<{ code: number | null; out: string }>((done) => {
  const env: NodeJS.ProcessEnv = { ...process.env, SUPABASE_TEST_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    SUPABASE_TEST_SERVICE_ROLE_KEY: "test-key", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" };
  for (const name of ["FACET_WARM_USER_ID", "SUPABASE_TEST_USER_ID", "TYPESAFE_API_KEY"]) delete env[name];
  const child = spawn("pnpm", ["exec", "tsx", "scripts/annotate-policy-categories.ts", ...flags], { cwd: process.cwd(), env });
  let out = "";
  child.stdout.on("data", (part) => { out += part; });
  child.stderr.on("data", (part) => { out += part; });
  child.on("close", (code) => done({ code, out }));
});

it("--categories-only only adds food groups to foods sorted before, and never starts the paid facet pass", async () => {
  const dry = await run("--categories-only");
  expect(dry.code, dry.out).toBe(0);
  expect(dry.out).toContain('1 "Peas, dried": [] → [beans]');
  expect(dry.out).not.toContain("Pasta salad");
  expect(dry.out).toContain("2 revision(s) left as they are");
  expect(seen).toEqual(["GET /rest/v1/catalog_food_revisions"]);
  seen.length = 0;
  const written = await run("--commit", "--categories-only");
  expect(written.code, written.out).toBe(0);
  expect(seen).toEqual(["GET /rest/v1/catalog_food_revisions",
    'PATCH /rest/v1/catalog_food_revisions eq.1 {"policy_categories":["beans"]}']);
}, 60_000);
