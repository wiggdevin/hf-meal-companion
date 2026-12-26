// node build.mjs [--only area] [--out dir] [--inline dir]
// Joins src/areas/*.mjs into one clickable page and refuses to build when something is missing, dead, drawn or unreadable.
// --only checks one area (links into other areas are allowed). --inline writes a single file that works on its own.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { B as T } from "../../../directions/2026-12-26/src/tokens.mjs";
import { manifest } from "./manifest.mjs";
import * as data from "./data.mjs";
import { kit as makeKit, css as kitCss } from "./kit.mjs";
import { frame, frameCss } from "./frame.mjs";
const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../../../../..");
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const only = arg("--only"), out = resolve(arg("--out") ?? join(here, "..")), inline = arg("--inline");
const req = createRequire(join(process.env.MODULES_ROOT ?? root, "package.json"));
const React = req("react"), { renderToStaticMarkup } = req("react-dom/server"), lucide = req("lucide-react");
const icon = (name, size = 20) => { if (!lucide[name]) throw new Error(`no Lucide icon ${name}`); return renderToStaticMarkup(React.createElement(lucide[name], { size, "aria-hidden": true, strokeWidth: 2 })); };
const problems = [], bad = (m) => problems.push(m);
const byId = Object.fromEntries(manifest.map((s) => [s.id, s]));
const kit = makeKit({ icon }), screens = {}, areas = [...new Set(manifest.map((s) => s.area))];
let state = { ...data.state }, blocks = { ...data.blocks };
for (const area of areas) {
  const file = join(here, "areas", `${area}.mjs`); if (!existsSync(file)) { if (!only) bad(`${area}: no file yet`); continue; }
  const text = readFileSync(file, "utf8");
  for (const [re, why] of [[/<(svg|canvas|path|polyline|circle)\b/i, "drawn picture"], [/clip-path|conic-gradient|radial-gradient|url\(|data:image/i, "drawn picture in css"]]) if (re.test(text)) bad(`${area}: ${why} (${text.match(re)[0]})`);
  const mod = await import(file), made = mod.default({ ...kit, ...data });
  Object.assign(state, mod.state ?? {}); Object.assign(blocks, mod.blocks ?? {});
  for (const [id, s] of Object.entries(made)) { const key = id.split(":")[0]; if (byId[key]?.area !== area) bad(`${id}: not in the manifest for ${area}`); if (screens[id]) bad(`${id}: made twice`); screens[id] = { ...s, area, key }; }
}
const checked = (s) => !only || s.area === only;
for (const s of manifest) if (checked(s) && !(s.kind === "template" ? Object.keys(screens).some((k) => k.startsWith(`${s.id}:`)) : screens[s.id])) bad(`${s.id}: in the manifest but not built`);
// Links, reach and copy.
const links = (h) => [...h.matchAll(/(?:href="#|data-then=")([^"]+)"/g)].map((m) => m[1]);
const reach = new Set(["today"]), queue = ["today"]; const known = (id) => screens[id];
while (queue.length) for (const to of links(screens[queue.shift()]?.html ?? "")) if (known(to) && !reach.has(to)) { reach.add(to); queue.push(to); }
for (const [id, s] of Object.entries(screens)) {
  if (!checked(s)) continue; const m = byId[s.key]; if (!m) continue;
  const to = links(s.html), seen = s.html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
  for (const l of to) if (!known(l) && !(only && byId[l.split(":")[0]] && byId[l.split(":")[0]].area !== only)) bad(`${id}: dead link #${l}`);
  if (!to.length && !/data-close/.test(s.html)) bad(`${id}: no way out`);
  if (!only && !reach.has(id)) bad(`${id}: can't be reached from Today`);
  if (m.kind === "sheet" && !byId[(s.over ?? "").split(":")[0]]) bad(`${id}: a sheet needs over: "<screen>"`);
  if (!/<h1\b/.test(s.html)) bad(`${id}: no h1`);
  if (/[!—]/.test(seen.replace(/&\w+;/g, ""))) bad(`${id}: exclamation mark or em dash in the words`);
  if (/ style="(?!--)/.test(s.html)) bad(`${id}: inline style other than a --variable`);
  for (const [, c] of s.html.matchAll(/data-a="([^"]+)"/g)) if (!existsSync(join(root, "public", c))) bad(`${id}: missing asset ${c}`);
  const css = s.css ?? ""; if (/#[0-9a-f]{3,8}\b|(?<!drop-shadow\([^)]*)\brgba?\(/i.test(css.replace(/(box-shadow|filter|background:linear-gradient\()[^;}]*/g, ""))) bad(`${id}: a colour that is not a token`);
  for (const [, px] of css.matchAll(/font(?:-size)?:[^;}]*?\b(\d+)px/g)) if (+px < 12) bad(`${id}: ${px}px type`);
}
if (problems.length) { console.error(problems.slice(0, 60).join("\n") + `\n${problems.length} problems`); if (!process.argv.includes("--force")) process.exit(1); }
const vars = Object.entries(T.colors).map(([k, v]) => `--${k}:${v}`).join(";") + `;--text:"${T.fonts.text}",sans-serif`;
const sections = Object.entries(screens).map(([id, s]) => { const m = byId[s.key]; return m ? `<section class="scr${m.kind === "sheet" ? " sheet" : ""}${s.tone ? ` ${s.tone}` : ""}" data-id="${id}" data-s="${s.key}"${s.over ? ` data-over="${s.over}" role="dialog" aria-modal="true" aria-label="${m.title}"` : ""} hidden>${s.html}</section>` : ""; }).join("\n");
const styles = [...new Map(Object.values(screens).filter((s) => s.css).map((s) => [s.key, s.css]))].map(([k, c]) => `[data-s="${k}"]{${c}}`).join("\n");
const used = [...new Set([...[...sections.matchAll(/data-a="([^"]+)"/g)].map((m) => m[1]), ...Object.values(data.dishes).flatMap((d) => d.photo ? [`meal-art/${d.photo}.webp`] : d.cuts.map((c) => `food-art/${c}.webp`))])];
const cache = process.env.ASSET_CACHE ?? (inline ? join(inline, ".cache") : null);
const small = (a) => { mkdirSync(cache, { recursive: true }); const from = join(root, "public", a); if (a.endsWith(".mp4")) return `data:video/mp4;base64,${readFileSync(from).toString("base64")}`; const to = join(cache, a.replace(/[/.]/g, "_") + ".webp"); if (!existsSync(to)) execFileSync("magick", [from, "-resize", a.startsWith("food-art") || a.startsWith("pet") ? "360x360>" : "800x1067>", "-quality", "76", to]); return `data:image/webp;base64,${readFileSync(to).toString("base64")}`; };
const page = (one) => {
  const font = join(root, "docs/design/directions/2026-12-26/fonts/HankenGrotesk.woff2"), rel = "../../directions/2026-12-26/fonts/HankenGrotesk.woff2";
  const assets = Object.fromEntries(used.map((a) => [a, one ? small(a) : `../../../../public/${a}`]));
  const pub = Object.fromEntries(manifest.map((s) => [s.id, { title: s.title }]));
  const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>JADOS prototype</title>
<style>@font-face{font-family:"Hanken Grotesk";src:url(${one ? `data:font/woff2;base64,${readFileSync(font).toString("base64")}` : rel}) format("woff2");font-weight:100 900;font-display:block}:root{${vars}}
${frameCss}${kitCss}${styles}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}</style></head><body>
${frame({ manifest, screens, icon, recipes: data.recipes, sections })}
<script>window.PROTO=${json({ screens: pub, assets, dishes: data.dishes, instead: data.instead, blocks, slots: data.slots, cart: data.cart, start: state })}</script><script>${readFileSync(join(here, "runtime.js"), "utf8")}</script></body></html>`;
};
mkdirSync(out, { recursive: true });
let html = page(false); if (out !== resolve(here, "..")) html = html.replaceAll("../../../../public/", `file://${root}/public/`).replaceAll("../../directions/", `file://${root}/docs/design/directions/`);
writeFileSync(join(out, "index.html"), html);
if (inline) { mkdirSync(inline, { recursive: true }); const f = join(inline, "jados-prototype.html"); writeFileSync(f, page(true)); console.log(`${f} ${(statSync(f).size / 1e6).toFixed(1)} MB`); }
console.log(`${only ?? "all"}: ${Object.values(screens).filter(checked).length} pages, ${manifest.filter(checked).length} listed screens`);
