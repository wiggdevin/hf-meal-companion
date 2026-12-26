// The desk around the phone: a list of every screen on wide windows, nothing at all on a real phone.
const names = { today: "Today", recipes: "Recipes", log: "Log and foods", shop: "Shop", train: "Train", community: "Community", you: "Dash, body and account", start: "Sign-in, setup and errors" };
export const frame = ({ manifest, screens, icon, recipes, sections }) => {
  const first = (s) => (s.kind === "template" ? `${s.id}:lemon-chicken-rice-broccoli` : s.id), areas = [...new Set(manifest.map((s) => s.area))];
  return `<div id="desk"><aside id="index"><div class="ih"><b>JADOS</b><button id="reset">${icon("RotateCcw", 18)}Start again</button></div><label class="fi">${icon("Search", 18)}<input id="find" type="search" placeholder="Find a screen" aria-label="Find a screen"></label><div id="list">${areas.map((a) => `<h2>${names[a]}</h2>${manifest.filter((s) => s.area === a && screens[first(s)]).map((s) => `<a href="#${first(s)}" data-s="${s.id}">${s.title}</a>`).join("")}`).join("")}</div></aside>
<main id="phone" aria-label="The app">${sections}<div id="scrim" data-close hidden></div><div id="toast" role="status"></div></main><div id="side"></div></div>`;
};
export const frameCss = `
*{box-sizing:border-box;scrollbar-width:none}::-webkit-scrollbar{display:none}html{-webkit-text-size-adjust:100%}html,body{margin:0;height:100%}body{font-family:var(--text);-webkit-font-smoothing:antialiased;color:var(--text-primary);background:var(--border)}
button{border:0;background:none;color:inherit;font:inherit;cursor:pointer;padding:0;text-align:inherit;-webkit-tap-highlight-color:transparent}a{-webkit-tap-highlight-color:transparent}em,i,u{font-style:normal;text-decoration:none}svg{display:block;flex:none}
button:focus-visible,a:focus-visible{outline:3px solid currentColor;outline-offset:2px}input:focus,textarea:focus{outline:0}
#desk{height:100%;display:grid;grid-template-columns:280px 1fr 280px;align-items:center;justify-items:center}
#phone{position:relative;width:390px;height:min(844px,calc(100vh - 32px));border-radius:44px;overflow:hidden;background:var(--background);isolation:isolate;--top:28px;--low:0px;box-shadow:0 40px 80px -30px rgb(11 11 12/.35)}
#scrim{position:absolute;inset:0;background:rgb(11 11 12/.5);z-index:8}#scrim[hidden]{display:none}#phone .sheet{z-index:9}
#toast{position:absolute;z-index:20;left:50%;top:20px;transform:translate(-50%,-90px);max-width:88%;padding:14px 22px;border-radius:99px;background:var(--capsule);color:var(--on-primary);font:600 14px/1.3 var(--text);white-space:nowrap;transition:transform .3s cubic-bezier(.2,.8,.2,1),visibility .3s;visibility:hidden;box-shadow:0 0 0 1px var(--track)}#toast.on{transform:translate(-50%,0);visibility:visible}
#index{align-self:stretch;justify-self:stretch;display:flex;flex-direction:column;min-height:0;padding:24px 8px 0 24px}#index .ih{display:flex;justify-content:space-between;align-items:center;font-size:20px}#reset{display:flex;gap:8px;align-items:center;min-height:44px;font:600 14px/1 var(--text)}.fi{display:flex;align-items:center;gap:10px;min-height:48px;border-radius:99px;background:var(--background);padding:0 16px;margin:12px 0}.fi input{border:0;background:none;font:500 16px/1 var(--text);min-width:0;flex:1}
#list{overflow:auto;flex:1;padding-bottom:40px}#list h2{font:600 14px/1 var(--text);color:var(--text-muted);margin:24px 0 6px 12px}#list a{display:flex;align-items:center;min-height:36px;padding:0 12px;border-radius:12px;color:inherit;text-decoration:none;font:500 14px/1.2 var(--text)}#list a[hidden]{display:none}#list a:hover{background:var(--surface)}#list a[aria-current]{background:var(--primary);color:var(--on-primary)}
@media(max-width:1100px){#desk{grid-template-columns:260px 1fr}#side{display:none}}
@media(max-width:720px){#desk{display:block}#index{display:none}#phone{position:fixed;inset:0;width:auto;height:auto;border-radius:0;box-shadow:none;--top:max(16px,env(safe-area-inset-top));--low:env(safe-area-inset-bottom)}}
`;
