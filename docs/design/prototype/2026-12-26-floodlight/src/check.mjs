// node check.mjs <index.html> [--sizes 390x844,320x640] [--only area] [--axe] [--no-click]
// Opens every screen in a browser. Checks width, tap size and contrast, then clicks every control once and reports what did nothing or broke.
// PLAYWRIGHT and AXE point at installed copies of playwright-core and axe.min.js.
import { createRequire } from "node:module";
import { resolve } from "node:path";
const req = createRequire(import.meta.url), { chromium } = req(process.env.PLAYWRIGHT ?? "playwright-core");
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; }, has = (n) => process.argv.includes(n);
const file = `file://${resolve(process.argv[2])}`, sizes = (arg("--sizes") ?? "390x844").split(",").map((s) => s.split("x").map(Number)), only = arg("--only");
const found = new Map(), say = (id, m) => { if (!found.has(id)) found.set(id, new Set()); found.get(id).add(m); };
let b; try { b = await chromium.launch(); } catch { b = await chromium.launch({ channel: "chrome" }); }
const open = async ([w, h]) => {
  const p = await b.newPage({ viewport: { width: w, height: h } }); p.now = "start";
  p.on("pageerror", (e) => say(p.now, `script error: ${e.message}`)); p.on("console", (m) => m.type() === "error" && say(p.now, `console: ${m.text()}`));
  await p.goto(file); await p.evaluate(() => { document.documentElement.dataset.still = 1; }); return p;
};
const first = await open([390, 844]);
let ids = await first.evaluate(() => [...document.querySelectorAll(".scr")].map((e) => [e.dataset.id, e.dataset.s])); await first.close();
if (only) { const { manifest } = await import("./manifest.mjs"); const mine = new Set(manifest.filter((s) => s.area === only).map((s) => s.id)); ids = ids.filter(([, s]) => mine.has(s)); }
// One of each kind of screen is enough for templates (24 recipes share a layout), except for size, which depends on the words.
const one = [...new Map(ids.map(([id, s]) => [s, id])).values()];
// Six pages share the work, so the whole prototype takes about a minute.
const share = async (list, job) => { const left = [...list]; await Promise.all(Array.from({ length: Math.min(6, left.length) }, () => job(function* () { while (left.length) yield left.shift(); }()))); };
let clicks = 0; const jobs = sizes.map((size) => () => share(ids, async (mine) => {
  const p = await open(size), tag = size.join("x");
  for (const [id] of mine) {
    p.now = id; const r = await p.evaluate(async (id) => {
      location.hash = id; await new Promise((r) => setTimeout(r, 25)); const e = document.querySelector(`[data-id="${CSS.escape(id)}"]`), o = [], W = e.getBoundingClientRect(); if (e.hidden) return ["does not open"];
      if (e.scrollWidth > e.clientWidth + 1) o.push(`wider than the phone by ${e.scrollWidth - e.clientWidth}px`);
      const scrolls = (x) => { for (let n = x.parentElement; n && n !== e; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowX) && n.scrollWidth > n.clientWidth + 1) return true; return false; };
      for (const x of e.querySelectorAll("a,button,input,textarea,select")) { const r = x.getBoundingClientRect(); if (r.width && (r.height < 43.5 || r.width < (innerWidth < 360 ? 40 : 43.5))) o.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${(x.ariaLabel || x.textContent).trim().slice(0, 30)}`); }
      for (const x of e.querySelectorAll("*")) { if (x.children.length || !x.textContent.trim() || !x.getClientRects().length) continue; const r = x.getBoundingClientRect(), c = getComputedStyle(x); if ((r.right > W.right + 1 || r.left < W.left - 14) && !scrolls(x)) o.push(`off the edge: ${x.textContent.trim().slice(0, 30)}`); if (parseFloat(c.fontSize) < 12) o.push(`type under 12px: ${x.textContent.trim().slice(0, 30)}`); }
      return [...new Set(o)];
    }, id); for (const m of r) say(id, `${tag} ${m}`);
  }
  await p.close();
}));
if (has("--axe")) jobs.push(() => share(one, async (mine) => {
  const p = await open([390, 844]); await p.addScriptTag({ path: process.env.AXE ?? req.resolve("axe-core/axe.min.js") });
  for (const id of mine) {
    p.now = id; await p.evaluate((i) => { location.hash = i; }, id); await p.waitForTimeout(60); await p.waitForFunction(() => [...document.querySelectorAll(".scr:not([hidden]) img[src]")].every((i) => i.complete));
    const r = await p.evaluate(async (id) => (await axe.run(document.querySelector(`[data-id="${CSS.escape(id)}"]`), { runOnly: ["wcag2a", "wcag2aa"] })).violations.map((v) => `axe ${v.id}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ").split(" > ").pop()} ${n.any[0]?.data?.contrastRatio ?? ""}`).join("; ")}${v.nodes.length > 3 ? ` and ${v.nodes.length - 3} more` : ""}`), id);
    for (const m of r) say(id, m);
  }
  await p.close();
}));
if (!has("--no-click")) jobs.push(() => share(one, async (mine) => {
  const p = await open([390, 844]);
  for (const id of mine) {
    p.now = id; const n = await p.evaluate((id) => { PROTO.restart(); location.hash = id; return new Promise((r) => setTimeout(() => r([...document.querySelectorAll(`[data-id="${CSS.escape(id)}"] :is(a,button)`)].filter((x) => x.getClientRects().length).length), 25)); }, id);
    for (let i = 0; i < n; i++) {
      clicks++; const r = await p.evaluate(async ({ id, i }) => {
        const wait = (t) => new Promise((r) => setTimeout(r, t)); PROTO.restart(id); await wait(12); const e = document.querySelector(`[data-id="${CSS.escape(id)}"]`), x = [...e.querySelectorAll("a,button")].filter((x) => x.getClientRects().length)[i]; if (!x) return null;
        const name = (x.ariaLabel || x.textContent).trim().replace(/\s+/g, " ").slice(0, 40) || "(no name)", to = x.getAttribute("href")?.slice(1);
        const look = () => [location.hash, JSON.stringify(PROTO.raw()), e.innerText, [...e.querySelectorAll("[aria-pressed],[aria-checked]")].map((n) => n.ariaPressed ?? n.ariaChecked).join(""), document.querySelector("#toast").className].join("|"), before = look(), already = (x.ariaPressed ?? x.ariaChecked) === "true";
        document.querySelector("#toast").classList.remove("on"); x.click(); await wait(20); const at = decodeURIComponent(location.hash.slice(1)), open = (document.querySelector(".sheet:not([hidden])") ?? document.querySelector(".scr:not([hidden])"))?.dataset.id;
        if (to && !x.hasAttribute("data-back") && !x.hasAttribute("data-close") && to !== at) return `"${name}" goes to ${at}, not ${to}`; if (at !== open && !document.querySelector(`[data-id="${CSS.escape(at)}"]`)) return null; if (at !== open) return `"${name}" shows ${open} for ${at}`;
        if (!already && !x.hasAttribute("aria-current") && look() === before && x.type !== "submit") return `"${name}" does nothing`; return x.ariaLabel || x.textContent.trim() ? null : `a control with no name`;
      }, { id, i }); if (r) say(id, r);
    }
  }
  await p.close();
}));
for (const job of jobs) await job();
await b.close();
for (const [id, ms] of found) for (const m of ms) console.log(`${id}: ${m}`);
console.log(`${ids.length} pages at ${sizes.map((s) => s.join("x")).join(" and ")}, ${clicks} controls clicked, ${[...found.values()].reduce((a, s) => a + s.size, 0)} findings`);
