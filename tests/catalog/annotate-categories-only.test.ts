import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";

const row = (id: number, description: string, stored: string[] | null) => ({ id, catalog_food_id: id, description, brand: null, category: null,
  prep_state: null, policy_categories: stored, catalog_foods: { source: "fdc_sr" }, catalog_ingredients: [], catalog_portions: [] });
const ROWS = [row(1, "Peas, dried", []), row(2, "Green peas, raw", []), row(3, "Lentils, raw", ["beans"]),
  row(4, "Pasta salad with dried peas", null), row(5, "Green peas, raw", ["onion_garlic"])];
const seen: string[] = [];
const writes: string[] = [];
let stored = structuredClone(ROWS);
let refresh: (() => void) | null = null;
// Applies a PATCH the way the database would: only where every predicate still matches the row.
const holds = (value: unknown, predicate: string) => predicate === "is.null" ? value === null
  : predicate === `eq.${Array.isArray(value) ? `{${value.map((k) => JSON.stringify(k)).join(",")}}` : String(value)}` && value !== null;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (part) => { body += part; }).on("end", () => {
    const url = new URL(req.url ?? "", "http://local");
    seen.push([req.method, url.pathname, url.searchParams.get("id"), body].filter(Boolean).join(" "));
    res.setHeader("content-type", "application/json");
    if (req.method === "GET") {
      res.end(JSON.stringify(stored));
      refresh?.();
      return;
    }
    writes.push(decodeURIComponent(url.search.replace(/\+/g, " ")));
    const hit = stored.filter((r) => [...url.searchParams].every(([name, value]) =>
      name === "select" || holds(r[name as keyof typeof r], value)));
    for (const r of hit) Object.assign(r, JSON.parse(body));
    res.end(JSON.stringify(hit.map(({ id }) => ({ id }))));
  });
});
beforeAll(() => new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); }));
afterAll(() => new Promise<void>((done) => { server.close(() => done()); }));

const run = (flags: string[], userId?: string) => new Promise<{ code: number | null; out: string }>((done) => {
  const env: NodeJS.ProcessEnv = { ...process.env, SUPABASE_TEST_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    SUPABASE_TEST_SERVICE_ROLE_KEY: "test-key", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1" };
  for (const name of ["FACET_WARM_USER_ID", "SUPABASE_TEST_USER_ID", "TYPESAFE_API_KEY"]) delete env[name];
  if (userId) env.FACET_WARM_USER_ID = userId;
  const child = spawn("pnpm", ["exec", "tsx", "scripts/annotate-policy-categories.ts", ...flags], { cwd: process.cwd(), env });
  let out = "";
  child.stdout.on("data", (part) => { out += part; });
  child.stderr.on("data", (part) => { out += part; });
  child.on("close", (code) => done({ code, out }));
});

it("--categories-only only adds food groups to foods sorted before, and never starts the paid facet pass", async () => {
  const dry = await run(["--categories-only"]);
  expect(dry.code, dry.out).toBe(0);
  expect(dry.out).toContain('1 "Peas, dried": [] → [beans]');
  expect(dry.out).not.toContain("Pasta salad");
  expect(dry.out).toContain("2 revision(s) left as they are");
  expect(seen).toEqual(["GET /rest/v1/catalog_food_revisions"]);
  seen.length = 0;
  const written = await run(["--commit", "--categories-only"]);
  expect(written.code, written.out).toBe(0);
  expect(seen).toEqual(["GET /rest/v1/catalog_food_revisions",
    'PATCH /rest/v1/catalog_food_revisions eq.1 {"policy_categories":["beans"]}']);
  expect(writes).toEqual(["?id=eq.1&description=eq.Peas, dried&category=is.null&policy_categories=eq.{}&select=id"]);
  expect(written.out).toContain("annotated 1 revision(s), skipped 0 changed since they were read");
}, 60_000);

it("--categories-only skips and counts a row that changed after it was read", async () => {
  stored = structuredClone(ROWS);
  // A provider refresh of the same revision lands between the read and the write.
  refresh = () => { Object.assign(stored[0]!, { description: "Onion soup", policy_categories: ["onion_garlic"] }); };
  const written = await run(["--commit", "--categories-only"]);
  refresh = null;
  expect(written.code, written.out).toBe(0);
  expect(stored[0]!.policy_categories).toEqual(["onion_garlic"]);
  expect(written.out).toContain("annotated 0 revision(s), skipped 1 changed since they were read");
}, 60_000);
