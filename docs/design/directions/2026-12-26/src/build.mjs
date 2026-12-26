// node docs/design/directions/2026-12-26/src/build.mjs [--inline <dir>]
// Writes a/index.html, b/index.html and a DESIGN.md for each from src/tokens.mjs.
// --inline also writes one self-contained file per direction into <dir>.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { A, B } from "./tokens.mjs";
import * as a from "./a.mjs";
import * as b from "./b.mjs";
import { prose } from "./prose.mjs";
const here = dirname(fileURLToPath(import.meta.url)), out = resolve(here, ".."), root = resolve(out, "../../../..");
// Icons are Lucide's own, unchanged. A worktree without node_modules can point at another checkout.
const req = createRequire(join(process.env.MODULES_ROOT ?? root, "package.json"));
const React = req("react"), { renderToStaticMarkup } = req("react-dom/server"), lucide = req("lucide-react");
const icon = (name, size = 20) => { if (!lucide[name]) throw new Error(`no Lucide icon ${name}`); return renderToStaticMarkup(React.createElement(lucide[name], { size, "aria-hidden": true, strokeWidth: 2 })); };
const mime = { webp: "image/webp", jpg: "image/jpeg", woff2: "font/woff2" };
const asset = (inline) => (abs, rel) => { if (!existsSync(abs)) throw new Error(`missing ${abs}`); return inline ? `data:${mime[abs.split(".").pop()]};base64,${readFileSync(abs).toString("base64")}` : rel; };
const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const ratio = (x, y) => { const [p, q] = [lum(x), lum(y)].sort((m, n) => n - m); return (p + 0.05) / (q + 0.05); };
const pairs = {
  a: [["text-primary", "background"], ["text-muted", "background"], ["text-muted", "surface"], ["text-muted", "raised"], ["on-primary", "primary"], ["primary", "background", 3], ["danger", "raised"], ["danger", "surface"], ["protein", "background", 3], ["carbs", "background", 3], ["fat", "background", 3], ["fat", "raised", 3]],
  b: [["text-primary", "background"], ["text-primary", "surface"], ["text-muted", "background"], ["text-muted", "surface"], ["on-primary", "primary"], ["on-primary-muted", "capsule"], ["text-primary", "yellow"], ["text-primary", "ice"], ["danger", "background"], ["danger", "surface"], ["protein", "capsule", 3], ["carbs", "capsule", 3], ["fat", "capsule", 3]],
};
function page(T, mod, inline) {
  const put = asset(inline);
  const img = (p) => put(join(root, "public", p), `../../../../../public/${p}`);
  const font = (f) => put(join(out, "fonts", f), `../fonts/${f}`);
  const files = { Anybody: "Anybody.woff2", Geist: "Geist.woff2", "Hanken Grotesk": "HankenGrotesk.woff2" };
  const faces = [...new Set(Object.values(T.fonts))].map((f) => `@font-face{font-family:"${f}";src:url(${font(files[f])}) format("woff2");font-weight:100 900;font-stretch:50% 150%;font-display:block}`).join("");
  const vars = Object.entries(T.colors).map(([k, v]) => `--${k}:${v}`).join(";") + `;--display:"${T.fonts.display}",sans-serif;--text:"${T.fonts.text}",sans-serif;` + Object.entries(T.rounded).map(([k, v]) => `--r-${k}:${v}`).join(";");
  const { screens, comps } = mod.default({ icon, img });
  const P = prose[T.key];
  const checks = pairs[T.key].map(([f, g, min = 4.5]) => { const r = ratio(T.colors[f], T.colors[g]); if (r < min) throw new Error(`${T.name}: ${f} on ${g} is ${r.toFixed(2)}, needs ${min}`); return [f, g, r, min]; });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>JADOS ${T.name}</title>
<meta name="design-source" content="${P.source}"><meta name="robots" content="noindex"><style>${faces}:root{${vars}}
@property --f{syntax:"<percentage>";inherits:true;initial-value:0%}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;font-family:var(--text);-webkit-font-smoothing:antialiased}button{border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:0;-webkit-tap-highlight-color:transparent}
em,i,u{font-style:normal;text-decoration:none}svg{display:block;flex:none}*{scrollbar-width:none}::-webkit-scrollbar{display:none}
button:focus-visible,a:focus-visible{outline:3px solid currentColor;outline-offset:3px}
.screen{position:relative;width:390px;height:844px;overflow:hidden;border-radius:40px;isolation:isolate;flex:none}
.sheet{max-width:1360px;margin:0 auto;padding:72px 40px 120px}.sheet>header{max-width:900px;margin-bottom:56px}.sheet>header h1{font-size:clamp(56px,10vw,128px);margin:0 0 20px}.sheet>header p,.lead{font-size:20px;line-height:1.5;margin:0;max-width:62ch}
.sheet>h2{font-size:40px;margin:96px 0 28px}.grid{display:grid;grid-template-columns:repeat(3,390px);gap:56px 40px;justify-content:center}.grid figure{margin:0}.grid figcaption{font:500 14px/1 var(--text);color:var(--text-muted);margin:0 0 14px 4px}
.comps{columns:3;column-gap:40px;max-width:1250px;margin:0 auto}.comp{break-inside:avoid;padding-bottom:56px}.comp h3{font:600 16px/1.3 var(--text);margin:0 0 4px}.comp>p{font:400 14px/1.45 var(--text);color:var(--text-muted);margin:0 0 18px}.cs{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}.wrap{display:flex;flex-wrap:wrap;gap:8px}
.sw{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}.sw div{height:116px;border-radius:var(--r-md);padding:12px;display:flex;flex-direction:column;justify-content:flex-end;font:500 14px/1.3 var(--text);border:1px solid var(--border)}.sw small{font-size:12px}
.types{display:grid;gap:28px}.types div{display:grid;grid-template-columns:200px 1fr;gap:24px;align-items:baseline}.types small{font:500 14px/1.4 var(--text);color:var(--text-muted)}
table{border-collapse:collapse;font:500 14px/1.4 var(--text)}td,th{text-align:left;padding:8px 28px 8px 0;border-bottom:1px solid var(--border)}
.rules{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:32px 40px}.rules h3{font:600 16px/1.3 var(--text);margin:0 0 6px}.rules p{margin:0;font:400 16px/1.5 var(--text);color:var(--text-muted)}.refs a{color:inherit}
@media(max-width:1300px){.grid{grid-template-columns:repeat(2,390px)}.comps{columns:2;max-width:820px}}
@media(max-width:860px){.grid{grid-template-columns:minmax(0,390px)}.comps{columns:1}.sheet{padding:40px 0 80px}.sheet>header,.sheet>h2,.sheet>section:not(.grid),.comps{padding-left:16px;padding-right:16px}.screen{width:100%;border-radius:0}.types div{grid-template-columns:minmax(0,1fr);gap:6px}.types{overflow:hidden}.types span{overflow-wrap:anywhere;zoom:.7}td,th{padding-right:12px}.rules{grid-template-columns:minmax(0,1fr)}}
@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
${mod.css}</style></head><body><main class="sheet">
<header><h1>${T.name}</h1><p>${P.lead}</p></header>
<section class="grid">${screens.map(([t, h]) => `<figure><figcaption>${t}</figcaption>${h}</figure>`).join("")}</section>
<h2>Components</h2><section class="comps">${comps.map(([t, d, h]) => `<div class="comp"><h3>${t}</h3><p>${d}</p>${h}</div>`).join("")}</section>
<h2>Colour</h2><section class="sw">${Object.entries(T.colors).map(([k, v]) => `<div style="background:${v};color:${lum(v) > 0.2 ? "#0a0a0b" : "#ffffff"}">${k}<small>${v}</small></div>`).join("")}</section>
<h2>Type</h2><section class="types">${Object.entries(T.type).map(([k, [f, s, w, l, t]]) => `<div><small>${k}<br>${T.fonts[f]} ${w}, ${s}/${Math.round(s * l)}</small><span style="font:${w} ${Math.min(s, 150)}px/${l} var(--${f});letter-spacing:${t};${T.key === "a" && f === "display" ? `font-stretch:${s > 100 ? 50 : 72}%` : ""}">${k.startsWith("numeral") ? "1,483" : "Salmon, rice, broccoli"}</span></div>`).join("")}</section>
<h2>Contrast</h2><section><table><tr><th>Pair</th><th>Ratio</th><th>Needs</th></tr>${checks.map(([f, g, r, m]) => `<tr><td>${f} on ${g}</td><td>${r.toFixed(1)}</td><td>${m}</td></tr>`).join("")}</table></section>
<h2>Rules</h2><section class="rules">${P.rules.map(([h, t]) => `<div><h3>${h}</h3><p>${t}</p></div>`).join("")}</section>
<h2>References</h2><section class="rules refs">${P.refs.map(([n, u, t]) => `<div><h3><a href="${u}">${n}</a></h3><p>${t}</p></div>`).join("")}</section>
</main><script>${mod.js}</script></body></html>`;
}
function design(T) {
  const q = (v) => JSON.stringify(String(v)), P = prose[T.key];
  const y = ["---", 'version: "alpha"', `name: ${q(`JADOS ${T.name}`)}`, `description: ${q(T.description)}`, "colors:", ...Object.entries(T.colors).map(([k, v]) => `  ${k}: ${q(v)}`), "typography:",
    ...Object.entries(T.type).flatMap(([k, [f, s, w, l, t]]) => [`  ${k}:`, `    fontFamily: ${q(T.fonts[f])}`, `    fontSize: "${s}px"`, `    fontWeight: ${w}`, `    lineHeight: "${Math.round(s * l)}px"`, `    letterSpacing: ${q(t)}`]),
    "rounded:", ...Object.entries(T.rounded).map(([k, v]) => `  ${k}: ${q(v)}`), "spacing:", ...[["xs", 4], ["sm", 8], ["md", 12], ["lg", 16], ["xl", 24], ["section", 40]].map(([k, v]) => `  ${k}: "${v}px"`), "components:",
    ...Object.entries(P.components).flatMap(([k, o]) => [`  ${k}:`, ...Object.entries(o).map(([p, v]) => `    ${p}: ${q(v)}`)]), "---"].join("\n");
  return `${y}\n\n# JADOS ${T.name}\n\nStatus: a proposed direction, not the app's contract. The contract is \`DESIGN.md\` at the repo root.\n\n${P.sections.map(([h, t]) => `## ${h}\n\n${t}`).join("\n\n")}\n`;
}
const at = process.argv.indexOf("--inline"), dir = at > 0 ? process.argv[at + 1] : null;
for (const [T, m] of [[A, a], [B, b]]) {
  writeFileSync(join(out, T.key, "index.html"), page(T, m, false));
  writeFileSync(join(out, T.key, "DESIGN.md"), design(T));
  if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `jados-${T.name.toLowerCase().replace(" ", "-")}.html`), page(T, m, true)); }
}
console.log("built a, b");
