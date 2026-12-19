// CI Build page gate (W079): checks CSP (incl. report-only) and Lighthouse mobile budgets.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), base = process.argv[2] ?? "http://localhost:3000";
const budget = JSON.parse(readFileSync(path.join(here, "..", "perf-budget.json"), "utf8")).pages;
const chromePath = process.env.CHROME_PATH; if (!chromePath) { console.error("page gate: set CHROME_PATH"); process.exit(2); }
const req = createRequire(path.join(here, "package.json")); const load = (n) => import(pathToFileURL(req.resolve(n)).href);
const [{ default: puppeteer }, { default: lighthouse }] = await Promise.all([load("puppeteer-core"), load("lighthouse")]);
const browser = await puppeteer.launch({ executablePath: chromePath,
  args: ["--headless=new", "--no-sandbox", "--remote-debugging-port=9333"] });
const failures = [], median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
try {
  for (const pagePath of budget.paths) { const url = new URL(pagePath, base).href, page = await browser.newPage(), seen = [];
    page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) seen.push(m.text()); });
    await page.evaluateOnNewDocument(() => document.addEventListener("securitypolicyviolation", (e) => {
      (window.__cspViolations ??= []).push(`${e.violatedDirective} blocked ${e.blockedURI || "inline"}`);
    })); const res = await page.goto(url, { waitUntil: "networkidle0", timeout: 60_000 });
    seen.push(...(await page.evaluate(() => window.__cspViolations ?? [])));
    const h = res?.headers() ?? {}, csp = h["content-security-policy-report-only"] ?? h["content-security-policy"] ?? "";
    if (!/script-src [^;]*'nonce-/.test(csp)) failures.push(`${pagePath}: no nonce script-src policy on the response`);
    new Set(seen).forEach((v) => failures.push(`${pagePath}: CSP violation: ${v}`));
    console.log(`${pagePath}: ${new Set(seen).size} CSP violations`); await page.close();
    const scores = {};
    for (let i = 0; i < budget.runs; i++) {
      const { lhr } = await lighthouse(url, { port: 9333, output: "json", logLevel: "error",
        onlyCategories: Object.keys(budget.minScores) });
      for (const [k, cat] of Object.entries(lhr.categories)) (scores[k] ??= []).push(cat.score ?? 0); }
    for (const [k, min] of Object.entries(budget.minScores)) {
      const s = median(scores[k] ?? [0]);
      console.log(`${pagePath}: ${k} ${s} (runs ${scores[k]?.join(", ")}), minimum ${min}`);
      if (s < min) failures.push(`${pagePath}: ${k} ${s}, minimum ${min}`); } }
} finally { await browser.close(); }
if (failures.length) { failures.forEach((f) => console.error(`page gate: ${f}`)); process.exit(1); }
