// The basics every screen shares: type, buttons, fields, the fill, the photo layer and the tab bar. Everything else is drawn per screen.
import { dishes } from "./data.mjs";
export const kit = ({ icon }) => {
  const img = (path, alt = "", cls = "") => `<img data-a="${path}" alt="${alt}"${cls ? ` class="${cls}"` : ""} decoding="async">`;
  const photo = (n, alt, cls) => img(`meal-art/${n}.webp`, alt, cls);
  const cut = (n, alt, cls) => img(`food-art/${n}.webp`, alt, cls);
  const clip = (n, alt, cls) => img(`training-clips/${n}-v1.jpg`, alt, cls);
  const thumb = (n, alt, cls) => img(`training-clips/${n}-v1-thumb.jpg`, alt, cls);
  const pet = (n, alt, cls) => img(`pet/${n}.webp`, alt, cls);
  // A dish: its photo when one is true to it, else its main ingredients side by side. Size it with .vis in the screen's css.
  const vis = (id, alt) => { const d = dishes[id]; if (!d) throw new Error(`no dish ${id}`); return `<span class="vis${d.photo ? "" : ` cuts k${d.cuts.length}`}">${d.photo ? photo(d.photo, alt ?? d.name) : d.cuts.map((c, i) => cut(c, i ? "" : (alt ?? d.name))).join("")}</span>`; };
  const ib = (href, name, label, attrs = "") => href ? `<a class="ib" href="#${href}" aria-label="${label}" ${attrs}>${icon(name, 22)}</a>` : `<button class="ib" aria-label="${label}" ${attrs}>${icon(name, 22)}</button>`;
  const nav = (on) => `<nav class="nav" aria-label="Main">${[["today", "Today", "Utensils"], ["shop", "Shop", "ShoppingBag"], ["train", "Train", "Dumbbell"], ["community", "Community", "Users"]].map(([id, t, i]) => `<a href="#${id}"${id === on ? ' aria-current="page"' : ""}>${icon(i, 24)}${t}</a>`).join("")}</nav>`;
  // The one photograph, behind the words. Its height and crop belong to the screen's css (.stage{height:620px} .stage img{object-position:50% 30%}).
  // shade: both (words at the top and the bottom), down (words at the bottom), top (words at the top).
  const stage = (picture, shade = "both") => `<div class="stage ${shade}">${picture}</div>`;
  // The figure that is also the gauge. of = the state key (or sum) for how much is done, 0 to 100. Always write the total beside it.
  const fill = (text, of, cls = "n1", attrs = "") => `<span class="${cls} fill" data-bar="${of}" ${attrs}>${text}</span>`;
  return { icon, img, photo, cut, clip, thumb, pet, vis, ib, nav, stage, fill };
};
export const css = `
@property --v{syntax:"<percentage>";inherits:true;initial-value:0%}
@keyframes rise{from{--v:0%}}
.scr{position:absolute;inset:0;overflow:hidden auto;overscroll-behavior:contain;background:var(--bg);color:var(--fg);--bg:var(--background);--fg:var(--text-primary);--soft:var(--text-muted);--card:var(--raised);display:flex;flex-direction:column;padding:var(--top) 16px 0;font:400 16px/1.45 var(--text)}
.scr[hidden]{display:none}.scr.lit{--bg:var(--text-primary);--fg:var(--on-light);--soft:var(--border);--card:color-mix(in srgb,var(--on-light) 9%,var(--text-primary))}
.scr>*{flex:none}.scr>:not(.stage){position:relative;z-index:1}.scr h1,.scr h2,.scr h3,.scr p,.scr ul,.scr ol,.scr dl,.scr dd,.scr figure{margin:0;padding:0}.scr ul,.scr ol{list-style:none}.scr h1:focus{outline:0}
.scr a{color:inherit;text-decoration:none}.scr img{display:block}
.sheet{inset:auto 0 0;max-height:92%;--bg:var(--surface);border-radius:28px 28px 0 0;padding:28px 16px calc(20px + var(--low))}
.n0,.n1,.n2,.n3,.n4,.t1,.t2,.t3{font-family:var(--display);font-weight:800;text-transform:uppercase}
.n0,.n1,.n2,.n3,.n4{display:inline-block;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.n0{font-size:53cqw;font-stretch:50%;line-height:.76;letter-spacing:.012em;padding:.02em .02em 0 0}.n1{font-size:40cqw;font-stretch:50%;line-height:.77;letter-spacing:.01em;padding:.02em .02em 0 0}.n2{font-size:96px;font-stretch:50%;line-height:.8;padding:.02em .02em 0 0}.n3{font-size:56px;font-stretch:60%;line-height:.85}.n4{font-size:28px;font-stretch:75%;line-height:1;font-weight:700}
.t1{font-size:40px;font-stretch:70%;line-height:.95;text-wrap:balance}.t2{font-size:28px;font-stretch:72%;line-height:1;text-wrap:balance}.t3{font-size:20px;font-stretch:80%;line-height:1.1;font-weight:700}.t4{font:600 16px/1.3 var(--text)}
.fill{--v:0%;background:linear-gradient(to top,var(--primary) var(--v),var(--fg) var(--v));-webkit-background-clip:text;background-clip:text;color:transparent;transition:--v .9s cubic-bezier(.2,.9,.25,1);animation:rise .9s cubic-bezier(.2,.9,.25,1)}[data-still] .fill{animation:none;transition:none}
.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.lab{font:500 14px/1.35 var(--text);color:var(--soft)}.soft{color:var(--soft)}.unit{font:500 14px/1 var(--text);color:var(--soft);margin-left:4px;text-transform:none;letter-spacing:0}
.mark{font:800 20px/1 var(--display);font-stretch:100%;letter-spacing:.02em;text-transform:uppercase}
.tag{display:inline-flex;align-items:center;gap:6px;background:var(--primary);color:var(--on-primary);font:700 14px/1 var(--text);padding:6px 10px;border-radius:var(--r-sm)}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;margin-bottom:16px!important}.scr>.top{z-index:3}
.stage{position:absolute;top:0;left:0;right:0;height:640px;z-index:0;overflow:hidden;background:var(--background)}.stage>img,.stage>video,.stage>.vis{width:100%;height:100%;object-fit:cover}.stage:after{content:"";position:absolute;inset:0;pointer-events:none}
.stage.both:after{background:linear-gradient(to bottom,rgb(10 10 11/.88) 0,rgb(10 10 11/.62) 36%,rgb(10 10 11/.05) 54%,rgb(10 10 11/.12) 62%,rgb(10 10 11/.9) 84%,var(--background) 98%)}.stage.down:after{background:linear-gradient(to bottom,rgb(10 10 11/.5) 0,rgb(10 10 11/.05) 22%,rgb(10 10 11/.1) 52%,rgb(10 10 11/.86) 80%,var(--background) 98%)}.stage.top:after{background:linear-gradient(to bottom,rgb(10 10 11/.92) 0,rgb(10 10 11/.7) 40%,rgb(10 10 11/.05) 72%,var(--background) 99%)}.scr>.stage.top{margin:0!important;z-index:0;display:block}
.ib{flex:none;width:44px;height:44px;border-radius:999px;background:var(--glass);backdrop-filter:blur(18px);color:var(--text-primary)!important;display:grid;place-items:center;--glass:rgb(34 34 38/.78)}.lit .ib{--glass:var(--card);color:var(--fg)!important}
.btn{min-height:56px;padding:8px 24px;border-radius:999px;background:var(--primary);color:var(--on-primary)!important;font:700 16px/1.2 var(--text);display:flex;align-items:center;justify-content:center;gap:.28em;width:100%;text-align:center;transition:transform .16s,background .2s}.btn>svg:first-child:not(:only-child){margin-right:6px}.btn>em{margin-left:auto}.btn.alt{background:var(--card);color:var(--fg)!important}.btn.done{background:var(--fg);color:var(--bg)!important}.btn.quiet{background:none;color:var(--fg)!important;min-height:48px}.btn.bad{background:var(--card);color:var(--danger)!important}.btn:active,.chip:active{transform:scale(.97)}.btn>em{margin-left:auto;font-weight:600}.btn:has(>em){justify-content:flex-start}
.link{min-width:44px;display:inline-flex;align-items:center;gap:6px;min-height:44px;font:600 16px/1.2 var(--text);text-decoration:underline!important;text-underline-offset:4px;text-decoration-thickness:2px}
.chip{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:44px;min-height:44px;padding:0 16px;border-radius:999px;background:var(--card);color:var(--fg)!important;font:500 14px/1 var(--text);white-space:nowrap;transition:transform .16s}.chip.glass{background:rgb(10 10 11/.6);background:linear-gradient(rgb(10 10 11/.6),rgb(10 10 11/.6));backdrop-filter:blur(18px)}.chip[aria-pressed=true],.chip[aria-current]{background:var(--fg);color:var(--bg)!important;font-weight:600}
.strip{display:flex;gap:8px;overflow-x:auto;margin:0 -16px!important;padding:0 16px!important}.strip>*{flex:none}
.foot{margin:auto -16px 0!important;padding:28px 16px calc(12px + var(--low));background:linear-gradient(transparent,var(--bg) 28px)}.scr>.foot{position:sticky;bottom:0;z-index:5}.foot>*+*{margin-top:8px!important}.foot:has(.nav){padding-bottom:var(--low)}
.nav{display:flex;margin:4px -16px 0}.nav a{flex:1;min-width:0;min-height:64px;display:flex;flex-direction:column;gap:6px;align-items:center;justify-content:center;font:500 12px/1 var(--text);color:var(--text-muted)}.nav a[aria-current]{color:var(--text-primary);font-weight:700}.nav a[aria-current] svg{color:var(--primary)}
.bar{display:block;height:8px;border-radius:4px;background:var(--border);overflow:hidden}.bar i{display:block;height:100%;width:var(--v,0%);background:var(--fg);transition:width .5s}
.in{display:block;width:100%;min-height:56px;padding:14px 18px;border:0;border-radius:var(--r-md);background:var(--card);color:var(--fg);font:500 16px/1.4 var(--text);outline:0;resize:none;transition:background .16s;caret-color:var(--primary)}.in:focus{background:var(--border)}.in::placeholder{color:var(--soft);opacity:1}.sheet .in{color-scheme:dark}
.sw{flex:none;width:56px;height:44px;display:grid;align-items:center}.sw:before{content:"";grid-area:1/1;height:32px;border-radius:999px;background:var(--border);transition:.2s}.sw:after{content:"";grid-area:1/1;width:26px;height:26px;margin-left:3px;border-radius:999px;background:var(--text-muted);transition:.2s}.sw:is([aria-pressed=true],[aria-checked=true]):before{background:var(--text-primary)}.sw:is([aria-pressed=true],[aria-checked=true]):after{margin-left:27px;background:var(--background)}
.vis{display:block;position:relative;overflow:hidden}.vis>img{width:100%;height:100%;object-fit:cover}.vis.cuts{display:flex;align-items:center;justify-content:center;background:var(--surface)}.vis.cuts>img{width:auto;height:auto;max-width:44%;max-height:78%;min-width:0;object-fit:contain;filter:drop-shadow(0 10px 14px rgb(0 0 0/.6))}.vis.cuts.k3>img{max-width:37%;margin:0 -2%}.vis.cuts.k1>img{max-width:60%}
.cutout{filter:drop-shadow(0 14px 16px rgb(0 0 0/.6));object-fit:contain}
[data-if][hidden]{display:none!important}
`;
