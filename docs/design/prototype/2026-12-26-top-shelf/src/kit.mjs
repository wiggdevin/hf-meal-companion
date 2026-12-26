// The basics every screen shares: type, buttons, the tab bar and the black capsule. Everything else is drawn per screen.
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
  // Black pill near the thumb: what is live on the left, one yellow action on the right.
  const cap = (left, small, href, label, attrs = "") => `<div class="cap"><span>${left}<small>${small}</small></span><a class="go" href="#${href}" ${attrs}>${label}</a></div>`;
  return { icon, img, photo, cut, clip, thumb, pet, vis, ib, nav, cap };
};
export const css = `
.scr{position:absolute;inset:0;overflow:hidden auto;overscroll-behavior:contain;background:var(--bg);color:var(--fg);--bg:var(--background);--fg:var(--text-primary);--soft:var(--text-muted);display:flex;flex-direction:column;padding:var(--top) 16px 0;font:400 16px/1.45 var(--text)}
.scr[hidden]{display:none}.scr.black{--bg:var(--capsule);--fg:var(--on-primary);--soft:var(--on-primary-muted)}.scr.ice{--bg:var(--ice);--soft:var(--text-primary)}.scr.grey{--bg:var(--surface)}.scr.yel{--bg:var(--yellow);--soft:var(--text-primary)}
.scr>*{flex:none}.scr h1,.scr h2,.scr h3,.scr p,.scr ul,.scr ol,.scr dl,.scr dd,.scr figure{margin:0;padding:0}.scr ul,.scr ol{list-style:none}.scr h1:focus{outline:0}
.scr a{color:inherit;text-decoration:none}.scr img{display:block}
.sheet{inset:auto 0 0;max-height:92%;border-radius:36px 36px 0 0;padding:28px 16px calc(20px + var(--low));box-shadow:0 -20px 60px rgb(11 11 12/.18)}
.t1{font:600 40px/1.02 var(--text);letter-spacing:-.035em;text-wrap:balance}.t2{font:600 28px/1.1 var(--text);letter-spacing:-.03em;text-wrap:balance}.t3{font:600 20px/1.2 var(--text);letter-spacing:-.02em}.t4{font:600 16px/1.3 var(--text)}
.n1,.n2,.n3{font-weight:300;font-variant-numeric:lining-nums tabular-nums}.n1{font-size:136px;line-height:.86;letter-spacing:-.045em;margin-left:-6px!important}.n2{font-size:64px;line-height:.95;letter-spacing:-.045em}.n3{font-size:40px;line-height:1;letter-spacing:-.04em}
.lab{font:500 14px/1.35 var(--text);color:var(--soft)}.soft{color:var(--soft)}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;margin-bottom:20px!important}
.ib{flex:none;width:44px;height:44px;border-radius:99px;background:var(--surface);color:var(--text-primary)!important;display:grid;place-items:center}.black .ib,.cap .ib{background:var(--track);color:var(--on-primary)!important}.grey .ib,.ice .ib,.yel .ib{background:var(--background)}
.btn{min-height:56px;padding:0 24px;border-radius:99px;background:var(--primary);color:var(--on-primary)!important;font:600 16px/1.2 var(--text);display:flex;align-items:center;justify-content:center;gap:10px;text-align:center;transition:transform .16s}.btn.soft{background:var(--surface);color:var(--text-primary)!important}.btn.white{background:var(--background);color:var(--text-primary)!important}.btn.bad{background:var(--surface);color:var(--danger)!important}.btn:active,.go:active,.chip:active{transform:scale(.97)}
.go{flex:none;min-height:56px;padding:0 26px;border-radius:99px;background:var(--yellow);color:var(--text-primary)!important;font:600 16px/1 var(--text);display:flex;align-items:center;justify-content:center;gap:10px;transition:transform .16s}.go.calm{background:var(--on-primary)}
.link{min-width:44px;display:inline-flex;align-items:center;min-height:44px;font:600 16px/1.2 var(--text);text-decoration:underline!important;text-underline-offset:4px;text-decoration-thickness:2px}
.chip{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:44px;height:44px;padding:0 16px;border-radius:99px;background:var(--surface);color:var(--text-primary)!important;font:600 14px/1 var(--text);white-space:nowrap;transition:transform .16s}.grey .chip{background:var(--background)}.chip[aria-pressed=true],.chip[aria-current]{background:var(--primary);color:var(--on-primary)!important}
.strip{display:flex;gap:8px;overflow-x:auto;margin:0 -16px!important;padding:0 16px!important}.strip>*{flex:none}
.cap{min-height:72px;border-radius:36px;background:var(--capsule);color:var(--on-primary);display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 8px 8px 24px;box-shadow:0 18px 36px -14px rgb(11 11 12/.45)}.cap>span{min-width:0;font:600 16px/1.2 var(--text)}.cap small{display:block;font:500 14px/1.25 var(--text);color:var(--on-primary-muted)}
.foot{position:sticky;bottom:0;z-index:5;margin:auto -16px 0!important;padding:28px 8px calc(8px + var(--low));background:linear-gradient(transparent,var(--bg) 28px)}.foot .btn{margin:0 8px}.foot>*+*{margin-top:8px!important}
.nav{display:flex;margin:4px 0 0}.nav a{flex:1;min-height:56px;display:flex;flex-direction:column;gap:5px;align-items:center;justify-content:center;font:500 12px/1 var(--text);color:var(--text-muted)}.nav a[aria-current]{color:var(--text-primary);font-weight:700}
.dock{border-radius:36px;background:var(--capsule);color:var(--on-primary);padding:22px 16px 16px;--soft:var(--on-primary-muted)}
.bar{display:block;height:10px;border-radius:9px;background:var(--border);overflow:hidden}.bar i{display:block;height:100%;width:var(--v,0%);border-radius:9px;background:var(--fg,var(--primary));transition:width .5s}.dock .bar,.cap .bar,.black .bar{background:var(--track)}
.in{display:block;width:100%;min-height:56px;padding:14px 18px;border:0;border-radius:20px;background:var(--surface);color:var(--text-primary);font:500 16px/1.4 var(--text);outline:0;resize:none}.grey .in{background:var(--background)}.in::placeholder{color:var(--text-muted);opacity:1}
.sw{flex:none;width:56px;height:44px;display:grid;align-items:center}.sw:before{content:"";grid-area:1/1;height:32px;border-radius:99px;background:var(--text-muted);transition:.2s}.sw:after{content:"";grid-area:1/1;width:26px;height:26px;margin-left:3px;border-radius:99px;background:var(--background);transition:.2s}.sw:is([aria-pressed=true],[aria-checked=true]):before{background:var(--primary)}.sw:is([aria-pressed=true],[aria-checked=true]):after{margin-left:27px}
.vis{display:block;position:relative;overflow:hidden}.vis>img{width:100%;height:100%;object-fit:cover}.vis.cuts{display:flex;align-items:center;justify-content:center;background:var(--surface)}.vis.cuts>img{width:auto;height:auto;max-width:44%;max-height:78%;min-width:0;object-fit:contain;filter:drop-shadow(0 10px 10px rgb(11 11 12/.2))}.vis.cuts.k3>img{max-width:37%;margin:0 -2%}.vis.cuts.k1>img{max-width:60%}
.cutout{filter:drop-shadow(0 12px 12px rgb(11 11 12/.2));object-fit:contain}
[data-if][hidden]{display:none!important}
`;
