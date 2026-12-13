#!/usr/bin/env node
/**
 * JADOS paired journey replay (Lane A, plan "01 · Audit and repair": A1, A2, A3, A5 to A8).
 * Drives each journey once as a person through the UI and once as an agent through the scoped
 * MCP path, against the LOCAL Supabase stack only, and writes a markdown and a JSON receipt.
 * Usage and safety rules: scripts/readiness/jados-journey.README.md.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CASES, PATHS, compareRuns, diffPaths, jsonReceipt, markdownReceipt, normalize, parseArgs, redact, stepStatus,
} from "./jados-journey.lib.mjs";
import {
  cleanupFixtures, loadPlaywright, localStack, snapshot, startServer, stopServer, userIdFor,
} from "./jados-journey.stack.mjs";
import { newPhone, ZONE } from "./jados-journey.ui.mjs";
import { agentA1, agentA2, agentA6, humanA1, humanA2, humanA6, RECIPE_B, seedA2, seedAgentAccount } from "./jados-journey.cases.mjs";
import { agentA3, humanA3, humanPinned } from "./jados-journey.shopping.mjs";
import { agentA5, humanA5 } from "./jados-journey.training.mjs";
import { agentA7, humanA7 } from "./jados-journey.health.mjs";
import { agentA8, humanA8 } from "./jados-journey.community.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SHOTS = join(homedir(), "Inbox/screenshots/jados-2026-12-12/lane-a");
const OUT = join(ROOT, "docs/audit/jados-replay");

function localDate(zone, at = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function harness({ origin, stack, seed, run, secrets }) {
  const tag = createHash("sha256").update(seed).digest("hex").slice(0, 6);
  const email = (role) => `jados-a-${tag}-${role}-${randomBytes(3).toString("hex")}@example.test`;
  const anchor = localDate(ZONE);
  const h = {
    origin, stack, seed, run, anchor, steps: [], comparisons: [], gaps: new Set(), findings: new Set(), issues: [],
    accounts: { H: { email: email("h") }, P: { email: email("p") }, G: { email: email("g") } },
    tokens: {}, phones: {}, toolNames: [], coachTurns: 0, mcp: null,
    userId: (e) => userIdFor(stack, e),
    snap: (id) => snapshot(stack, id),
    gapNote: (text) => h.gaps.add(text),
    finding: (text) => h.findings.add(redact(text, secrets())),
    async shot(page, name, goto) {
      if (goto) await page.goto(goto, { waitUntil: "domcontentloaded" }).then(() => page.waitForTimeout(3_000)).catch(() => {});
      const file = join(SHOTS, `run${run}-${name}.png`);
      try { await page.screenshot({ path: file }); } catch { return null; }
      return file.replace(homedir(), "~");
    },
    compare(caseId, what, a, b, drop = []) {
      const keep = (v) => Object.fromEntries(Object.entries(v ?? {}).filter(([k]) => !drop.includes(k)));
      const na = normalize(keep(a), { anchor });
      const nb = normalize(keep(b), { anchor });
      const differences = diffPaths(na, nb);
      h.comparisons.push({ case: caseId, what, equal: differences.length === 0, differences });
    },
    async step(meta, fn) {
      const started = Date.now();
      let record;
      try {
        const r = await fn();
        record = { ...meta, ...r, status: stepStatus(r) };
      } catch (error) {
        const lines = redact(String(error?.message ?? error), secrets()).split("\n");
        const waited = lines.find((text) => text.includes("waiting for"))?.replace(/^[\s-]+/, "");
        const page = h.phones[meta.path]?.page;
        record = { ...meta, status: "BLOCKED", actual: `blocked: ${[lines[0], waited].filter(Boolean).join(" ").slice(0, 400)}`,
          after: page ? await h.shot(page, `${meta.id.toLowerCase()}-blocked`) : null };
      }
      record.actual = redact(record.actual ?? "", secrets());
      record.anchor = anchor;
      record.ms = Date.now() - started;
      h.steps.push(record);
      process.stdout.write(`${record.id.padEnd(6)} ${record.status.padEnd(7)} ${record.title}\n`);
    },
  };
  return h;
}

function blockedReceiptSteps(reason) {
  const steps = [];
  for (const c of CASES) for (const path of PATHS) {
    steps.push({ case: c, path, id: `${c}-${path === "human" ? "H" : "G"}0`, title: "Journey", input: "—",
      expected: "Journey runs", actual: `blocked: ${reason}`, status: "BLOCKED" });
  }
  return steps;
}

async function runOnce({ args, stack, origin, run, browser }) {
  const secrets = () => [stack.serviceKey, stack.anonKey, stack.dbUrl, ...["G", "P", "G5", "G7", "G7b", "G8"].map((k) => h?.tokens?.[k]?.raw)].filter(Boolean);
  const h = harness({ origin, stack, seed: args.seed, run, secrets });
  const pre = await cleanupFixtures(stack);
  h.preCleanup = pre;
  try {
    h.phones.human = await newPhone(browser, h.issues);
    h.phones.agent = await newPhone(browser, h.issues);
    await seedAgentAccount(h);
    await humanA1(h);
    await agentA1(h);
    await seedA2(h);
    await humanA2(h);
    await agentA2(h);
    await humanA3(h);
    await agentA3(h);
    await humanPinned(h, RECIPE_B);
    await humanA6(h);
    await agentA6(h);
    // Last: an imported workout adds a health source and can move the day's energy.
    await humanA5(h);
    await agentA5(h);
    await humanA7(h);
    await agentA7(h);
    await humanA8(h);
    await agentA8(h);
  } catch (error) {
    h.issues.push(`run stopped: ${redact(String(error?.message ?? error), secrets()).split("\n")[0]}`);
    if (!h.steps.length) h.steps.push(...blockedReceiptSteps(h.issues.at(-1)));
  } finally {
    for (const phone of Object.values(h.phones)) await phone.ctx?.close().catch(() => {});
  }
  const post = await cleanupFixtures(stack);
  return {
    label: "baseline", date: localDate(Intl.DateTimeFormat().resolvedOptions().timeZone), seed: args.seed,
    commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(),
    origin, backend: new URL(stack.url).host, agentPath: `scoped MCP /api/mcp with a member-minted token (${h.mcp?.calls ?? 0} MCP requests); ${h.coachTurns} coach turn(s)`,
    model: "none (no model key reaches the server; zero paid calls)",
    cleanup: `${post.deleted} fixture account(s) deleted at end (${pre.deleted} leftover before start); rows left ${JSON.stringify(post.leftRows)}; users left ${post.leftUsers}${post.errors.length ? `; errors ${post.errors.join("; ")}` : ""}`,
    steps: h.steps, comparisons: h.comparisons, gaps: [...h.gaps].sort(), tools: h.toolNames,
    issues: [...new Set([...h.issues, ...[...h.findings].map((f) => `finding: ${f}`)])],
    cleanupOk: post.ok,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  mkdirSync(SHOTS, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  const receipts = [];
  let server = null;
  let browser = null;
  try {
    const stack = localStack();
    server = await startServer({ cwd: ROOT, port: args.port, stack,
      log: (line) => { if (/error/i.test(line)) process.stderr.write(redact(line, [stack.serviceKey, stack.anonKey])); } });
    const { chromium } = await loadPlaywright();
    browser = await chromium.launch({ headless: true });
    for (let run = 1; run <= args.runs; run += 1) {
      process.stdout.write(`\n— run ${run} of ${args.runs} (seed ${args.seed})\n`);
      receipts.push(await runOnce({ args, stack, origin: server.origin, run, browser }));
    }
  } catch (error) {
    const reason = redact(String(error?.message ?? error)).split("\n")[0];
    receipts.push({ label: "baseline", date: localDate(Intl.DateTimeFormat().resolvedOptions().timeZone), seed: args.seed,
      commit: "—", origin: `http://localhost:${args.port}`, backend: "unavailable", agentPath: "not run", model: "none",
      cleanup: "not run", steps: blockedReceiptSteps(reason), comparisons: [], gaps: [], issues: [reason] });
  } finally {
    await browser?.close().catch(() => {});
    stopServer(server);
  }
  const base = join(OUT, `${receipts[0].date}-baseline`);
  receipts.forEach((r, i) => writeFileSync(`${base}${i ? `.run${i + 1}` : ""}.json`, `${redact(JSON.stringify(jsonReceipt(r), null, 2))}\n`));
  let md = markdownReceipt(receipts[0]);
  if (receipts.length > 1) {
    const cmp = compareRuns(receipts[0], receipts[1]);
    md += `\n## Determinism\n\nRun 1 digest \`${cmp.digestA}\`, run 2 digest \`${cmp.digestB}\`: ${cmp.agree ? "the two receipts agree" : `they differ at ${cmp.differences.slice(0, 20).join(", ")}`}.\n`;
    process.stdout.write(`\nrun 1 ${cmp.digestA} · run 2 ${cmp.digestB} · ${cmp.agree ? "AGREE" : `DIFFER (${cmp.differences.length})`}\n`);
  }
  writeFileSync(`${base}.md`, redact(md));
  process.stdout.write(`\nreceipt ${base.replace(`${ROOT}/`, "")}.md\n`);
  const blocked = receipts.some((r) => r.steps.every((s) => s.status === "BLOCKED"));
  process.exitCode = blocked ? 2 : receipts.every((r) => r.cleanupOk !== false) ? 0 : 3;
}

await main();
