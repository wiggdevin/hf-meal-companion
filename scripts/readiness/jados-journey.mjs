#!/usr/bin/env node
/** JADOS paired journey replay runner (Lane A: A1, A2, A3, A5–A8). See jados-journey.README.md. */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CASES, PATHS, compareRuns, diffPaths, jsonReceipt, localDate, markdownReceipt,
  normalize, parseArgs, redact, stepStatus } from "./jados-journey.lib.mjs";
import { cleanupFixtures, loadPlaywright, localStack, snapshot, sql, sqlJson, startServer, stopServer, userIdFor }
  from "./jados-journey.stack.mjs";
import { newPhone, ZONE } from "./jados-journey.ui.mjs";
import { agentA1, agentA2, agentA6, humanA1, humanA2, humanA6, RECIPE_B, seedA2, seedAgentAccount } from "./jados-journey.cases.mjs";
import { agentA3, humanA3, humanPinned } from "./jados-journey.shopping.mjs";
import { agentA5, humanA5 } from "./jados-journey.training.mjs";
import { agentA7, humanA7 } from "./jados-journey.health.mjs";
import { agentA8, humanA8 } from "./jados-journey.community.mjs";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SHOTS = join(homedir(), "Inbox/screenshots/jados-2026-12-12/lane-a"); const OUT = join(ROOT, "docs/audit/jados-replay");
const hostDate = () => localDate(Intl.DateTimeFormat().resolvedOptions().timeZone);
function harness({ origin, stack, seed, run, secrets }) {
  const tag = createHash("sha256").update(seed).digest("hex").slice(0, 6), anchor = localDate(ZONE);
  const email = (r) => `jados-a-${tag}-${r}-${randomBytes(3).toString("hex")}@example.test`;
  const h = {
    origin, stack, seed, run, anchor, steps: [], comparisons: [], gaps: new Set(), findings: new Set(), issues: [],
    accounts: { H: { email: email("h") }, P: { email: email("p") }, G: { email: email("g") } },
    tokens: {}, phones: {}, toolNames: [], coachTurns: 0, mcp: null,
    userId: (e) => userIdFor(stack, e), snap: (id) => snapshot(stack, id),
    gapNote: (t) => h.gaps.add(t), finding: (t) => h.findings.add(redact(t, secrets())),
    async shot(page, name, goto) {
      if (goto) await page.goto(goto, { waitUntil: "domcontentloaded" }).then(() => page.waitForTimeout(3_000)).catch(() => {});
      const file = join(SHOTS, `run${run}-${name}.png`);
      return await page.screenshot({ path: file }).then(() => file.replace(homedir(), "~"), () => null); },
    compare(caseId, what, a, b, drop = []) {
      const keep = (v) => Object.fromEntries(Object.entries(v ?? {}).filter(([k]) => !drop.includes(k)));
      const differences = diffPaths(normalize(keep(a), { anchor }), normalize(keep(b), { anchor }));
      h.comparisons.push({ case: caseId, what, equal: !differences.length, differences }); },
    async step(meta, fn) {
      const t0 = Date.now(); let rec; try { const r = await fn(); rec = { ...meta, ...r, status: stepStatus(r) }; }
      catch (err) {
        const lines = redact(String(err?.message ?? err), secrets()).split("\n");
        const waited = lines.find((t) => t.includes("waiting for"))?.replace(/^[\s-]+/, ""); const page = h.phones[meta.path]?.page;
        rec = { ...meta, status: "BLOCKED", actual: `blocked: ${[lines[0], waited].filter(Boolean).join(" ").slice(0, 400)}`,
          after: page ? await h.shot(page, `${meta.id.toLowerCase()}-blocked`) : null }; }
      rec.actual = redact(rec.actual ?? "", secrets()); rec.anchor = anchor; rec.ms = Date.now() - t0;
      h.steps.push(rec); process.stdout.write(`${rec.id.padEnd(6)} ${rec.status.padEnd(7)} ${rec.title}\n`); },
    s(id, title, input, expected, fn) {
      return h.step({ case: id.slice(0, 2), path: id.includes("-H") ? "human" : "agent", id, title, input, expected }, fn); },
    gap(id, title, input, expected, actual) { return h.s(id, title, input, expected, async () => ({ actual, gap: true })); },
    q: (query) => sql(stack, query), qj: (query) => sqlJson(stack, query), };
  return h; }
const blockedSteps = (reason) => CASES.flatMap((c) => PATHS.map((path) => ({ case: c, path,
  id: `${c}-${path === "human" ? "H" : "G"}0`, title: "Journey", input: "—",
  expected: "Journey runs", actual: `blocked: ${reason}`, status: "BLOCKED" })));
async function runOnce({ args, stack, origin, run, browser }) {
  let h;
  const secrets = () => [stack.serviceKey, stack.anonKey, stack.dbUrl,
    ...["G", "P", "G5", "G7", "G7b", "G8"].map((k) => h?.tokens?.[k]?.raw)].filter(Boolean);
  h = harness({ origin, stack, seed: args.seed, run, secrets }); const pre = await cleanupFixtures(stack); h.preCleanup = pre;
  try {
    h.phones.human = await newPhone(browser, h.issues); h.phones.agent = await newPhone(browser, h.issues);
    for (const fn of [seedAgentAccount, humanA1, agentA1, seedA2, humanA2, agentA2, humanA3, agentA3,
      (x) => humanPinned(x, RECIPE_B), humanA6, agentA6, humanA5, agentA5, humanA7, agentA7, humanA8, agentA8]) await fn(h);
  } catch (err) {
    h.issues.push(`run stopped: ${redact(String(err?.message ?? err), secrets()).split("\n")[0]}`);
    if (!h.steps.length) h.steps.push(...blockedSteps(h.issues.at(-1)));
  } finally { for (const p of Object.values(h.phones)) await p.ctx?.close().catch(() => {}); }
  const post = await cleanupFixtures(stack);
  return { label: "baseline", date: hostDate(), seed: args.seed,
    commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
    origin, backend: new URL(stack.url).host,
    agentPath: `scoped MCP /api/mcp with a member-minted token (${h.mcp?.calls ?? 0} MCP requests); ${h.coachTurns} coach turn(s)`,
    model: "none (no model key reaches the server; zero paid calls)",
    cleanup: `${post.deleted} fixture account(s) deleted at end (${pre.deleted} leftover before start); `
      + `rows left ${JSON.stringify(post.leftRows)}; users left ${post.leftUsers}`
      + `${post.errors.length ? `; errors ${post.errors.join("; ")}` : ""}`,
    steps: h.steps, comparisons: h.comparisons, gaps: [...h.gaps].sort(), tools: h.toolNames,
    issues: [...new Set([...h.issues, ...[...h.findings].map((f) => `finding: ${f}`)])], cleanupOk: post.ok }; }
async function main() {
  const args = parseArgs(process.argv.slice(2)); mkdirSync(SHOTS, { recursive: true }); mkdirSync(OUT, { recursive: true });
  const receipts = []; let server = null, browser = null;
  try {
    const stack = localStack();
    server = await startServer({ cwd: ROOT, port: args.port, stack,
      log: (l) => { if (/error/i.test(l)) process.stderr.write(redact(l, [stack.serviceKey, stack.anonKey])); } });
    browser = await (await loadPlaywright()).chromium.launch({ headless: true });
    for (let run = 1; run <= args.runs; run += 1) {
      process.stdout.write(`\n— run ${run} of ${args.runs} (seed ${args.seed})\n`);
      receipts.push(await runOnce({ args, stack, origin: server.origin, run, browser })); }
  } catch (err) {
    const reason = redact(String(err?.message ?? err)).split("\n")[0];
    receipts.push({ label: "baseline", date: hostDate(), seed: args.seed, commit: "—",
      origin: `http://localhost:${args.port}`, backend: "unavailable", agentPath: "not run", model: "none",
      cleanup: "not run", steps: blockedSteps(reason), comparisons: [], gaps: [], issues: [reason] });
  } finally { await browser?.close().catch(() => {}); stopServer(server); }
  const base = join(OUT, `${receipts[0].date}-baseline`);
  receipts.forEach((r, i) => writeFileSync(`${base}${i ? `.run${i + 1}` : ""}.json`,
    `${redact(JSON.stringify(jsonReceipt(r), null, 2))}\n`));
  let md = markdownReceipt(receipts[0]);
  if (receipts.length > 1) {
    const cmp = compareRuns(receipts[0], receipts[1]);
    md += `\n## Determinism\n\nRun 1 digest \`${cmp.digestA}\`, run 2 digest \`${cmp.digestB}\`: `
      + `${cmp.agree ? "the two receipts agree" : `they differ at ${cmp.differences.slice(0, 20).join(", ")}`}.\n`;
    process.stdout.write(`\nrun 1 ${cmp.digestA} · run 2 ${cmp.digestB} · ${cmp.agree ? "AGREE" : `DIFFER (${cmp.differences.length})`}\n`);
  }
  writeFileSync(`${base}.md`, redact(md));
  process.stdout.write(`\nreceipt ${base.replace(`${ROOT}/`, "")}.md\n`);
  process.exitCode = receipts.some((r) => r.steps.every((s) => s.status === "BLOCKED")) ? 2
    : receipts.every((r) => r.cleanupOk !== false) ? 0 : 3; }
await main();
