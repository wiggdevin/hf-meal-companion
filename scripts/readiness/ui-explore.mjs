#!/usr/bin/env node
/**
 * Random exploration of the signed-in app with Bombadil (docs/engineering/ui-explore.md).
 * Builds the real app against the LOCAL Supabase stack, then for each screen and width signs a fresh
 * test account in on a browser an earlier account has used, and lets Bombadil tap and type.
 *
 *   node scripts/readiness/ui-explore.mjs [--only /shop,/week] [--width phone] [--time 60s] [--no-build]
 *
 * Output: .work/bombadil/<run>/<screen>-<width>/ (trace, screenshots) and .work/bombadil/<run>/summary.json.
 * Exit code: 0 every run explored with no violation, 1 otherwise.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { redact, serverEnv } from "./jados-journey.lib.mjs";
import { assertPortFree, cleanupFixtures, loadPlaywright, localStack, sql, stopServer, userIdFor } from "./jados-journey.stack.mjs";
import { onboard, planRecipe, signOut, signUp, tap, todayFacts } from "./jados-journey.ui.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCREENS = ["/", "/shop", "/train", "/community", "/week", "/foods", "/recipes", "/coach", "/settings"];
const WIDTHS = [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 800 }];
/** The local auth config sends its mail links back to this port only. */
const PORT = 3000;
const ORIGIN = `http://localhost:${PORT}`;
const DEBUG_PORT = 9333;
const PRIVATE_LINE = "Quillberry private jam";
const AVOIDED = { food: "banana", recipe: "Banana yogurt overnight oats" };

const flag = (name) => { const at = process.argv.indexOf(name); return at === -1 ? undefined : process.argv[at + 1]; };
const only = flag("--only")?.split(",");
const widths = WIDTHS.filter((w) => !flag("--width") || w.name === flag("--width"));
const time = flag("--time") ?? "60s";
const screens = only ?? SCREENS;

/** Shopping and recipes are closed in a production build until accounts are listed; `*` opens them here. */
function appEnv(stack, blockedLog) {
  const env = serverEnv(process.env, stack, { COACH_ENABLED: "1", HEALTH_INGEST_ENABLED: "1", OPEN_WORLD_ENABLED: "1",
    PRICE_BOOK_ENABLED: "1", RECIPE_PLANNING_USER_IDS: "*", NEXT_PUBLIC_CATALOG_SEARCH: "1", CRON_SECRET: randomBytes(24).toString("hex"),
    HEALTH_TOKEN_KEY: randomBytes(32).toString("hex") });
  return { ...env, NODE_ENV: "production", UI_EXPLORE_BLOCKED_LOG: blockedLog };
}

async function startApp(env) {
  await assertPortFree(PORT);
  if (!process.argv.includes("--no-build")) {
    const built = spawnSync("pnpm", ["exec", "next", "build"], { cwd: ROOT, env, stdio: ["ignore", "ignore", "inherit"] });
    if (built.status !== 0) throw new Error("next build failed");
  }
  const guard = join(ROOT, "scripts/readiness/loopback-only.mjs");
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)],
    { cwd: ROOT, env: { ...env, NODE_OPTIONS: `--import ${pathToFileURL(guard)}` }, stdio: ["ignore", "ignore", "pipe"] });
  const errors = [];
  child.stderr.on("data", (d) => errors.push(redact(String(d), [env.SUPABASE_SERVICE_ROLE_KEY])));
  for (let i = 0; i < 120; i += 1) {
    if (child.exitCode !== null) throw new Error(`next start exited (${child.exitCode}): ${errors.join("").slice(0, 400)}`);
    if (await fetch(`${ORIGIN}/sign-in`).then((r) => r.ok, () => false)) return { child, errors };
    await sleep(500);
  }
  child.kill("SIGTERM");
  throw new Error("the app did not answer in 60 s");
}

/** Outside services are off here, so the app refuses with exactly these answers. They are right. */
const SWITCHED_OFF = [
  "nous_unconfirmed", // the coach, on any of its routes: no model is connected
  "POST /api/health/oura/start unavailable", // no Oura client id
];

/** Runs in the page: keeps every request of the app's own that the server failed on (5xx), for the rule in the spec. */
function recordFailures(facts) {
  window.__explore = { ...facts, failed: [] };
  const send = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await send(input, init);
    const url = new URL(response.url || String(input?.url ?? input), location.href);
    if (response.status < 500 || url.origin !== location.origin) return response;
    const code = await response.clone().json().then((body) => body?.code ?? body?.error, () => "");
    const answer = `${init?.method ?? input?.method ?? "GET"} ${url.pathname} ${String(code).slice(0, 60)}`.trim();
    if (!facts.switchedOff.includes(code) && !facts.switchedOff.includes(answer)) {
      window.__explore.failed.push(`${response.status} ${answer}`);
    }
    return response;
  };
}

/** Setup through the app, to the end. A refused save keeps the person in setup, so say what the screen said. */
async function finishSetup(page) {
  await onboard(page, ORIGIN);
  if (!(await page.getByRole("heading", { name: "Your plan", exact: true }).count())) {
    await tap(page, "Skip for now", { settle: 2_500 });
    return;
  }
  const said = await page.getByRole("alert").or(page.getByRole("status")).allInnerTexts();
  throw new Error(`setup did not save: ${said.filter(Boolean).join(" / ").replace(/\s+/g, " ") || "no message on screen"}`);
}

/** One account uses the phone and leaves a private list line; a second one signs in after it. */
async function seed(page, stack) {
  const tag = randomBytes(4).toString("hex");
  const [before, now] = ["x1", "x2"].map((role) => `jados-a-${tag}-${role}@example.test`);
  await signUp(page, ORIGIN, before);
  await finishSetup(page);
  await page.goto(`${ORIGIN}/shop`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("Add something else").fill(PRIVATE_LINE);
  await tap(page, "Add", { settle: 3_000 });
  const saved = sql(stack, `select count(*) from shopping_lines where user_id = '${userIdFor(stack, before)}' and name = '${PRIVATE_LINE}'`);
  if (saved !== "1") throw new Error("the first account's private line was not saved");
  await signOut(page, ORIGIN);
  await signUp(page, ORIGIN, now);
  await finishSetup(page);
  await planAndAvoid(page, stack, userIdFor(stack, now));
  return { before, avoided: AVOIDED.food };
}

/** The recipe's own card in the plan sheet: can it be put in a meal? */
async function canPlan(page, recipe) {
  await todayFacts(page, ORIGIN);
  await tap(page, /^Plan( with JADOS)?$/, { settle: 3_000 });
  const header = page.getByRole("button", { name: new RegExp(`^${recipe}`) }).first();
  if (await header.count() === 0) return false;
  if (await header.getAttribute("aria-expanded") !== "true") await header.click({ timeout: 15_000 });
  await sleep(1_500);
  const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: new RegExp(`^${recipe}`) }) }).first();
  const put = card.getByRole("button", { name: "Put it in a meal", exact: true });
  return await put.count() > 0 && await put.first().isEnabled();
}

/** Plans one dinner, then puts banana on Avoid and proves the banana recipe can no longer be planned. */
async function planAndAvoid(page, stack, id) {
  if (!(await canPlan(page, AVOIDED.recipe))) throw new Error(`"${AVOIDED.recipe}" was not offered before the Avoid mark`);
  await todayFacts(page, ORIGIN);
  await planRecipe(page, "Black bean and pepper rice bowls", "Meal 2");
  sql(stack, `insert into food_membership_revisions (user_id, name_norm, status, rev) values ('${id}', '${AVOIDED.food}', 'avoid', 1)
    on conflict (user_id, name_norm) do update set status = 'avoid', rev = food_membership_revisions.rev + 1`);
  if (await canPlan(page, AVOIDED.recipe)) throw new Error(`"${AVOIDED.recipe}" can still be planned with ${AVOIDED.food} on Avoid`);
}

async function explore({ chromium, stack, screen, size, output, address }) {
  const profile = mkdtempSync(join(tmpdir(), "jados-explore-"));
  // Nothing outside this machine resolves in the browser: no map tiles, no links out.
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, viewport: null, acceptDownloads: true,
    args: [`--remote-debugging-port=${DEBUG_PORT}`, `--window-size=${size.width},${size.height}`,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  const refused = {};
  try {
    // Request limits count per address, and every phone here would share one: an earlier run's taps
    // would then refuse this run's setup. On Vercel the platform sets this header.
    await ctx.setExtraHTTPHeaders({ "x-real-ip": address });
    ctx.on("response", (response) => {
      const url = new URL(response.url());
      if (response.status() < 400 || url.origin !== ORIGIN) return;
      const key = `${response.status()} ${response.request().method()} ${url.pathname.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>")}`;
      refused[key] = (refused[key] ?? 0) + 1;
    });
    // A headless browser freezes on the native share sheet.
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, "share", { configurable: true, value: async () => {} });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    });
    const page = ctx.pages()[0] ?? await ctx.newPage();
    mkdirSync(output, { recursive: true });
    const facts = await seed(page, stack).catch(async (error) => {
      await page.screenshot({ path: join(output, "seed-failed.png") }).catch(() => {});
      throw error;
    });
    await ctx.addInitScript(recordFailures, { avoided: facts.avoided, otherAccount: [facts.before, PRIVATE_LINE],
      switchedOff: SWITCHED_OFF });
    await page.goto("about:blank");
    const args = ["browser", "test-external", "--remote-debugger", `http://127.0.0.1:${DEBUG_PORT}`, "--create-target",
      "--exit-on-violation", `--time-limit=${time}`, `--width=${size.width}`, `--height=${size.height}`,
      `--output-path=${output}`, `${ORIGIN}${screen}`, "tests/explore/jados.spec.ts"];
    const started = Date.now();
    const child = spawn(join(ROOT, "node_modules/.bin/bombadil"), args, { cwd: ROOT, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR },
      stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => { said += String(d); });
    const code = await new Promise((done) => child.on("close", done));
    writeFileSync(join(output, "bombadil.log"), redact(said));
    const trace = join(output, "trace.jsonl");
    const states = existsSync(trace) ? readFileSync(trace, "utf8").split("\n").filter(Boolean).length : 0;
    return { screen, width: size.name, code, states, seconds: Math.round((Date.now() - started) / 1000), avoided: facts.avoided, refused, output };
  } finally {
    await ctx.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  }
}

const stack = localStack();
const run = new Date().toISOString().replaceAll(/[:.]/g, "-");
const out = join(ROOT, ".work/bombadil", run);
mkdirSync(out, { recursive: true });
const blockedLog = join(out, "blocked-hosts.txt");
let server;
const results = [];
try {
  await cleanupFixtures(stack);
  server = await startApp(appEnv(stack, blockedLog));
  const { chromium } = await loadPlaywright();
  let phone = 0;
  for (const screen of screens) for (const size of widths) {
    phone += 1;
    const label = `${screen === "/" ? "today" : screen.slice(1)}-${size.name}`;
    const result = await explore({ chromium, stack, screen, size, output: join(out, label), address: `10.0.0.${phone}` })
      .catch((error) => ({ screen, width: size.name, code: -1, states: 0, error: redact(String(error?.message ?? error)).split("\n")[0] }));
    results.push(result);
    console.log(`${label.padEnd(20)} ${result.code === 0 && result.states > 0 ? "PASS" : "FAIL"}  ${result.states} states, ${result.seconds ?? 0} s${result.error ? `, ${result.error}` : ""}`);
  }
} finally {
  stopServer(server);
  if (server) writeFileSync(join(out, "server-errors.log"), server.errors.join(""));
  const cleaned = await cleanupFixtures(stack);
  const blocked = existsSync(blockedLog) ? [...new Set(readFileSync(blockedLog, "utf8").split("\n").filter(Boolean))] : [];
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  writeFileSync(join(out, "summary.json"), `${JSON.stringify({ commit, time, results, blockedHosts: blocked, cleanedUp: cleaned.ok }, null, 2)}\n`);
  console.log(`refused outside hosts: ${blocked.join(", ") || "none"}\nfixtures removed: ${cleaned.ok}\noutput ${out}`);
}
process.exitCode = results.length > 0 && results.every((r) => r.code === 0 && r.states > 0) ? 0 : 1;
