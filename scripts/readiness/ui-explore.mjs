#!/usr/bin/env node
/** Bombadil UI exploration runner (docs/engineering/ui-explore.md). Used by `pnpm test:explore`. */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { redact, serverEnv } from "./jados-journey.lib.mjs";
import { assertPortFree, cleanupFixtures, loadPlaywright, localStack, sql, stopServer, userIdFor } from "./jados-journey.stack.mjs";
import { btn, collapse, goto, onboard, planRecipe, signOut, signUp, tap, todayFacts } from "./jados-journey.ui.mjs";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCREENS = ["/", "/shop", "/train", "/community", "/week", "/foods", "/recipes", "/coach", "/settings"];
const WIDTHS = [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 800 }];
const PORT = 3000, ORIGIN = `http://localhost:${PORT}`, DEBUG_PORT = 9333;
const PRIVATE_LINE = "Quillberry private jam", AVOIDED = { food: "banana", recipe: "Banana yogurt overnight oats" };
const SWITCHED_OFF = ["nous_unconfirmed", "POST /api/health/oura/start unavailable"];
const flag = (n) => { const i = process.argv.indexOf(n); return i === -1 ? undefined : process.argv[i + 1]; };
const screens = flag("--only")?.split(",") ?? SCREENS, time = flag("--time") ?? "60s";
const widths = WIDTHS.filter((w) => !flag("--width") || w.name === flag("--width"));
const appEnv = (stack, blockedLog) => ({
  ...serverEnv(process.env, stack, { COACH_ENABLED: "1", HEALTH_INGEST_ENABLED: "1", OPEN_WORLD_ENABLED: "1",
    PRICE_BOOK_ENABLED: "1", RECIPE_PLANNING_USER_IDS: "*", NEXT_PUBLIC_CATALOG_SEARCH: "1",
    CRON_SECRET: randomBytes(24).toString("hex"), HEALTH_TOKEN_KEY: randomBytes(32).toString("hex") }),
  NODE_ENV: "production", UI_EXPLORE_BLOCKED_LOG: blockedLog });
async function startApp(env) {
  await assertPortFree(PORT);
  if (!process.argv.includes("--no-build") && spawnSync("pnpm", ["exec", "next", "build"],
    { cwd: ROOT, env, stdio: ["ignore", "ignore", "inherit"] }).status !== 0) throw new Error("next build failed");
  const guard = pathToFileURL(join(ROOT, "scripts/readiness/loopback-only.mjs"));
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(PORT)],
    { cwd: ROOT, env: { ...env, NODE_OPTIONS: `--import ${guard}` }, stdio: ["ignore", "ignore", "pipe"] });
  const errors = []; child.stderr.on("data", (d) => errors.push(redact(String(d), [env.SUPABASE_SERVICE_ROLE_KEY])));
  for (let i = 0; i < 120; i += 1, await sleep(500)) {
    if (child.exitCode !== null) throw new Error(`next start exited (${child.exitCode}): ${errors.join("").slice(0, 400)}`);
    if (await fetch(`${ORIGIN}/sign-in`).then((r) => r.ok, () => false)) return { child, errors }; }
  child.kill("SIGTERM"); throw new Error("the app did not answer in 60 s"); }
function recordFailures(facts) {
  window.__explore = { ...facts, failed: [] }; const send = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const res = await send(input, init), url = new URL(res.url || String(input?.url ?? input), location.href);
    if (res.status < 500 || url.origin !== location.origin) return res;
    const code = await res.clone().json().then((b) => b?.code ?? b?.error, () => "");
    const ans = `${init?.method ?? input?.method ?? "GET"} ${url.pathname} ${String(code).slice(0, 60)}`.trim();
    if (!facts.switchedOff.includes(code) && !facts.switchedOff.includes(ans)) window.__explore.failed.push(`${res.status} ${ans}`);
    return res; }; }
async function finishSetup(page) {
  await onboard(page, ORIGIN);
  if (!(await page.getByRole("heading", { name: "Your plan", exact: true }).count()))
    return void await tap(page, "Skip for now", { settle: 2_500 });
  const said = await page.getByRole("alert").or(page.getByRole("status")).allInnerTexts();
  throw new Error(`setup did not save: ${collapse(said.filter(Boolean).join(" / ")) || "no message on screen"}`); }
async function canPlan(page, recipe) {
  await todayFacts(page, ORIGIN); await tap(page, /^Plan( with JADOS)?$/, { settle: 3_000 });
  const header = btn(page, new RegExp(`^${recipe}`)).first(); if (!(await header.count())) return false;
  if (await header.getAttribute("aria-expanded") !== "true") { await header.click({ timeout: 15_000 }); await sleep(1_500); }
  const put = btn(page.getByRole("article").filter({ has: btn(page, new RegExp(`^${recipe}`)) }).first(), "Put it in a meal");
  return (await put.count()) > 0 && await put.first().isEnabled(); }
async function seed(page, stack) {
  const tag = randomBytes(4).toString("hex"), [before, now] = ["x1", "x2"].map((r) => `jados-a-${tag}-${r}@example.test`);
  await signUp(page, ORIGIN, before); await finishSetup(page);
  await goto(page, `${ORIGIN}/shop`); await page.getByLabel("Add something else").fill(PRIVATE_LINE);
  await tap(page, "Add", { settle: 3_000 });
  const saved = sql(stack, "select count(*) from shopping_lines "
    + `where user_id = '${userIdFor(stack, before)}' and name = '${PRIVATE_LINE}'`);
  if (saved !== "1") throw new Error("the first account's private line was not saved");
  await signOut(page, ORIGIN); await signUp(page, ORIGIN, now); await finishSetup(page);
  if (!(await canPlan(page, AVOIDED.recipe))) throw new Error(`"${AVOIDED.recipe}" was not offered before the Avoid mark`);
  await todayFacts(page, ORIGIN); await planRecipe(page, "Black bean and pepper rice bowls", "Meal 2");
  sql(stack, `insert into food_membership_revisions (user_id, name_norm, status, rev) values ('${userIdFor(stack, now)}', `
    + `'${AVOIDED.food}', 'avoid', 1) on conflict (user_id, name_norm) do update set status = 'avoid', `
    + "rev = food_membership_revisions.rev + 1");
  if (await canPlan(page, AVOIDED.recipe)) throw new Error(`"${AVOIDED.recipe}" can still be planned with ${AVOIDED.food} on Avoid`);
  return { before, avoided: AVOIDED.food }; }
async function explore({ chromium, stack, screen, size, output, address }) {
  const profile = mkdtempSync(join(tmpdir(), "jados-explore-")), refused = {};
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, viewport: null, acceptDownloads: true,
    args: [`--remote-debugging-port=${DEBUG_PORT}`, `--window-size=${size.width},${size.height}`,
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1"] });
  try {
    await ctx.setExtraHTTPHeaders({ "x-real-ip": address });
    ctx.on("response", (res) => {
      const url = new URL(res.url()); if (res.status() < 400 || url.origin !== ORIGIN) return;
      const k = `${res.status()} ${res.request().method()} ${url.pathname.replaceAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>")}`;
      refused[k] = (refused[k] ?? 0) + 1; });
    await ctx.addInitScript(() => {
      Object.defineProperty(navigator, "share", { configurable: true, value: async () => {} });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true }); });
    const page = ctx.pages()[0] ?? await ctx.newPage(); mkdirSync(output, { recursive: true });
    const facts = await seed(page, stack).catch(async (e) => {
      await page.screenshot({ path: join(output, "seed-failed.png") }).catch(() => {}); throw e; });
    await ctx.addInitScript(recordFailures, { avoided: facts.avoided, otherAccount: [facts.before, PRIVATE_LINE],
      switchedOff: SWITCHED_OFF });
    await page.goto("about:blank");
    const args = ["browser", "test-external", "--remote-debugger", `http://127.0.0.1:${DEBUG_PORT}`, "--create-target",
      "--exit-on-violation", `--time-limit=${time}`, `--width=${size.width}`, `--height=${size.height}`,
      `--output-path=${output}`, `${ORIGIN}${screen}`, "tests/explore/jados.spec.ts"];
    const started = Date.now(), { PATH, HOME, TMPDIR } = process.env;
    const child = spawn(join(ROOT, "node_modules/.bin/bombadil"), args,
      { cwd: ROOT, env: { PATH, HOME, TMPDIR }, stdio: ["ignore", "pipe", "pipe"] });
    let said = ""; for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { said += String(d); });
    const code = await new Promise((done) => child.on("close", done)); writeFileSync(join(output, "bombadil.log"), redact(said));
    const trace = join(output, "trace.jsonl");
    const states = existsSync(trace) ? readFileSync(trace, "utf8").split("\n").filter(Boolean).length : 0;
    return { screen, width: size.name, code, states, seconds: Math.round((Date.now() - started) / 1000),
      avoided: facts.avoided, refused, output };
  } finally { await ctx.close().catch(() => {}); rmSync(profile, { recursive: true, force: true }); } }
const stack = localStack(), out = join(ROOT, ".work/bombadil", new Date().toISOString().replaceAll(/[:.]/g, "-"));
mkdirSync(out, { recursive: true }); const blockedLog = join(out, "blocked-hosts.txt"), results = []; let server;
try {
  await cleanupFixtures(stack); server = await startApp(appEnv(stack, blockedLog));
  const { chromium } = await loadPlaywright(); let phone = 0;
  for (const screen of screens) for (const size of widths) {
    phone += 1; const label = `${screen === "/" ? "today" : screen.slice(1)}-${size.name}`;
    const res = await explore({ chromium, stack, screen, size, output: join(out, label), address: `10.0.0.${phone}` })
      .catch((e) => ({ screen, width: size.name, code: -1, states: 0, error: redact(String(e?.message ?? e)).split("\n")[0] }));
    results.push(res);
    console.log(`${label.padEnd(20)} ${res.code === 0 && res.states > 0 ? "PASS" : "FAIL"}  `
      + `${res.states} states, ${res.seconds ?? 0} s${res.error ? `, ${res.error}` : ""}`); }
} finally {
  stopServer(server); if (server) writeFileSync(join(out, "server-errors.log"), server.errors.join(""));
  const cleaned = await cleanupFixtures(stack);
  const blocked = existsSync(blockedLog) ? [...new Set(readFileSync(blockedLog, "utf8").split("\n").filter(Boolean))] : [];
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const summary = { commit, time, results, blockedHosts: blocked, cleanedUp: cleaned.ok };
  writeFileSync(join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`refused outside hosts: ${blocked.join(", ") || "none"}\nfixtures removed: ${cleaned.ok}\noutput ${out}`); }
process.exitCode = results.length > 0 && results.every((r) => r.code === 0 && r.states > 0) ? 0 : 1;
