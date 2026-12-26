// Building a list: budget, days, meals, store, preview. What gets added comes from the meals that are kept.
import { groceries } from "./shop.mjs";
export const state = { "s.span": "3" };

export default ({ icon, ib, cart, extras, stores, recipes, parts, itemOf }) => {
  const S = {}, all = groceries(cart, extras);
  const slotNames = [["breakfast", "Breakfast", "B"], ["snack1", "Morning snack", "S"], ["lunch", "Lunch", "L"], ["snack2", "Afternoon snack", "S"], ["dinner", "Dinner", "D"]];
  // Saturday is today. The 4th and 5th days show for 5 or 7, the last two only for the whole week.
  const days = [["Sat", "Saturday", "26"], ["Sun", "Sunday", "27"], ["Mon", "Monday", "28"], ["Tue", "Tuesday", "29"], ["Wed", "Wednesday", "30"], ["Thu", "Thursday", "31"], ["Fri", "Friday", "1"]];
  const span = (i) => (i > 4 ? "s.span=7" : i > 2 ? "s.span!=3" : ""), when = (...c) => c.filter(Boolean).join(" & ");
  const meal = (i, s) => (i === 0 ? s : s === "dinner" ? `w.${days[i][0]}` : `w.${days[i][0]}.${s}`);
  const step = (n, to) => `<div class="top">${ib(to, n === 1 ? "X" : "ArrowLeft", n === 1 ? "Close" : "Back", "data-back")}<p class="lab">Step ${n} of 5</p></div>`;

  S["shop-build-budget"] = {
    lead: "A sentence with the budget as the gap to fill",
    html: `${step(1, "shop")}<h1 class="sr">Set a budget</h1><p class="say">Keep my list under</p>
<p class="gap"><small>$</small><b data-text="budget">75</b></p>
<div class="pm"><button class="ib" aria-label="5 dollars less" data-step="budget" data-by="-5" data-min="25" data-set="s.nobudget=">${icon("Minus", 24)}</button><button class="ib" aria-label="5 dollars more" data-step="budget" data-by="5" data-max="200" data-set="s.nobudget=">${icon("Plus", 24)}</button></div>
<p class="say">this week.</p>
<div class="foot"><a class="btn" href="#shop-build" data-set="s.nobudget=">Choose the days</a><a class="btn quiet" href="#shop-build" data-set="s.nobudget=1">Skip the budget</a></div>`,
    css: `.say{font:800 56px/.95 var(--display);font-stretch:60%;text-transform:uppercase}.top+h1+.say{margin-top:auto!important}.gap{display:flex;align-items:flex-start;border-bottom:4px solid var(--primary);margin:20px 0 16px!important;padding-bottom:10px}.gap b{font:800 62cqw/.78 var(--display);font-stretch:50%}.gap small{font:800 18cqw/1 var(--display);font-stretch:60%;margin-right:6px}.pm{display:flex;justify-content:flex-end;gap:12px;margin-bottom:16px}.pm .ib{width:64px;height:64px}`,
  };

  S["shop-build"] = {
    lead: "Three, five or seven as giant numerals to choose from",
    html: `${step(2, "shop-build-budget")}<h1 class="t2">Days to shop for</h1>
<div class="sp">${["3", "5", "7"].map((n) => `<button data-set="s.span=${n}" data-on="s.span=${n}" aria-label="${n} days">${n}</button>`).join("")}</div>
<p class="sum"><b data-calc="s.span * 5 - 5 + meals - mealsEaten"></b> meals to cover, from today</p>
<ol>${days.map(([, long, n], i) => `<li${span(i) ? ` data-if="${span(i)}"` : ""}><time>${n}</time><span><b>${i ? long : "Today"}</b><small data-text="${meal(i, "dinner")}.name"></small>${i ? "" : `<small><i data-calc="meals - mealsEaten"></i> meals left today</small>`}</span></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#shop-build-meals">Check the meals</a></div>`,
    css: `.sp{display:grid;grid-template-columns:repeat(3,1fr);margin:16px 0 12px}.sp button{font:800 44cqw/.82 var(--display);font-stretch:50%;text-align:center;color:var(--text-muted);padding:6px 0 10px;border-bottom:6px solid var(--border)}.sp [aria-pressed=true]{color:var(--fg);border-color:var(--primary)}.sum{font:500 16px/1.3 var(--text);margin-bottom:20px!important}.sum b{font:800 36px/1 var(--display);font-stretch:62%;margin-right:4px}li{display:grid;grid-template-columns:56px 1fr;gap:12px;align-items:center;min-height:68px;border-top:1px solid var(--border)}time{font:800 48px/1 var(--display);font-stretch:52%;color:var(--text-muted)}li b{display:block;font:600 16px/1.3 var(--text)}li small{display:block;font:400 14px/1.35 var(--text);color:var(--text-muted)}li i{font-style:normal}`,
  };

  S["shop-build-meals"] = {
    lead: "A wall of dinner photos, tap one to leave it out",
    html: `${step(3, "shop-build")}<h1 class="t2">Dinners for these days</h1><p class="lab sub">Tap a dinner to leave it out.</p>
<div class="wall">${days.map(([d, long], i) => `<button${i === 1 || i === 2 ? "" : ` data-if="${when(span(i), i ? "" : "!ate.dinner")}"`} data-toggle="s.x.${d}.dinner" data-on="!s.x.${d}.dinner"><span data-vis="${meal(i, "dinner")}"></span><span class="w"><b>${i ? long : "Tonight"}</b><small data-text="${meal(i, "dinner")}.name"></small></span><i>${icon("Check", 18)}</i><em>Left out</em></button>`).join("")}</div>
<a class="link" href="#shop-customize">Change breakfast, lunch and snacks</a>
<div class="foot"><a class="btn" href="#shop-build-stores">Pick a store</a></div>`,
    css: `.sub{margin:8px 0 14px!important}.wall{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:0 -16px 8px!important}.wall button{position:relative;height:208px;overflow:hidden;text-align:left;background:var(--surface)}.wall button:first-child{grid-column:1/3;height:232px}.wall .vis{height:100%;width:100%}.wall .vis.cuts{padding-bottom:48px}.w{position:absolute;inset:auto 0 0;padding:44px 12px 12px;background:linear-gradient(transparent,rgb(10 10 11/.94) 55%)}.w b{display:block;font:800 28px/1 var(--display);font-stretch:58%;text-transform:uppercase}.w small{display:block;font:500 12px/1.3 var(--text);margin-top:4px}.wall i{position:absolute;right:10px;top:10px;width:32px;height:32px;border-radius:99px;background:var(--fg);color:var(--on-light);display:grid;place-items:center}.wall em{display:none;position:absolute;left:10px;top:12px;font:700 14px/1 var(--text);font-style:normal;background:var(--background);padding:8px 10px;border-radius:var(--r-sm)}.wall [aria-pressed=false] .vis{opacity:.28;filter:grayscale(1)}.wall [aria-pressed=false] i{display:none}.wall [aria-pressed=false] em{display:block}.link{align-self:flex-start}`,
  };

  // Which list items each dish needs.
  const need = {}; const put = (id, name) => { const k = /berries/i.test(name) ? "berries" : /sauce|salsa/i.test(name) ? null : itemOf(name.toLowerCase()); if (k) (need[k] ??= new Set()).add(id); };
  const ids = Object.keys(parts);
  for (const id of ids) { const r = recipes.find((x) => x.id === id); for (const n of r ? r.lines.map((l) => l[0]) : parts[id].map((p) => p[0])) put(id, n); }
  // "~" matches part of a word, so a dish whose id holds a shorter one that needs the item has to be ruled out.
  const match = (key, k) => { const yes = [...need[k]], not = ids.filter((id) => !need[k].has(id) && yes.some((y) => id.includes(y))); return `${key}~${yes.join("|")}${not.length ? ` & !${key}~${not.join("|")}` : ""}`; };
  const rows = Object.keys(need).map((k) => days.map(([d], i) => slotNames.map(([s]) => `<i data-row="gk_${k}|1|0|0|0" data-if="${when(span(i), `allowed.${k}`, `!pan.${k} & !new.${k} & !ph.${k}`, `!s.x.${d}.${s}`, i ? "" : `!ate.${s} & !skip.${s}`, match(meal(i, s), k))}"></i>`).join("")).join("")).join("");
  const buy = all.filter((g) => need[g.key]);
  const one = (g) => `sum.gk_${g.key}.n / sum.gk_${g.key}.n`;
  const cost = (rate) => buy.map((g) => `${one(g)} * ${(Math.round(g.price * rate * 100) / 100).toFixed(2)}`).join(" + ");
  const count = buy.map(one).join(" + "), now = buy.map((g) => `${one(g)} * price.${g.key}`).join(" + ");

  S["shop-build-stores"] = {
    lead: "Three store names as tall as a hand, with this basket's price at each",
    html: `${step(4, "shop-build-meals")}<h1 class="lab">Where will you shop?</h1>
<div class="st">${[["corner", "0.4 mi, small market"], ["hill", "1.2 mi, supermarket"], ["bay", "2.1 mi, discount grocery"]].map(([s, far]) => `<button data-set="store=${s}" data-on="store=${s}"><b>${stores[s][0]}</b><span>${far}</span><em>$<i data-calc="${cost(stores[s][1])}" data-dp="2"></i></em></button>`).join("")}</div>
<label class="nm"><span class="lab">Name this list</span><input class="in" data-key="s.listname" maxlength="24" aria-label="List name"></label>
<a class="link" href="#stores-near">Find stores near you</a>
<div class="foot"><a class="btn" href="#shop-preview">Check my list</a></div>`,
    css: `.st{margin:6px 0 20px}.st button{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:8px 12px;width:100%;padding:18px 0;border-bottom:1px solid var(--border);text-align:left;color:var(--text-muted)}.st b{grid-column:1/3;font:800 17cqw/.82 var(--display);font-stretch:50%;text-transform:uppercase}.st span{font:500 14px/1.3 var(--text)}.st em{font:800 32px/1 var(--display);font-stretch:62%;font-style:normal}.st i{font-style:normal}.st [aria-pressed=true]{color:var(--fg);box-shadow:inset 0 -4px 0 var(--primary)}.nm{display:block}.nm .in{margin-top:8px}.link{align-self:flex-start;margin-top:4px}`,
  };

  S["shop-preview"] = {
    lead: "What the basket costs as one figure, then the food in it",
    html: `${step(5, "shop-build-stores")}<h1 class="lab">Before you accept</h1>
<p class="big"><small>$</small><b data-calc="${now}" data-dp="2"></b></p>
<p class="say"><b data-calc="${count}"></b> groceries for your meals at <span data-text="shopName">Corner Market</span></p>
<p class="vd" data-if="!s.nobudget & ${now} lt budget">Under your $<span data-text="budget"></span> budget.</p><p class="vd over" data-if="!s.nobudget & ${now} gt budget">Over your $<span data-text="budget"></span> budget.</p>
<ul>${buy.map((g) => `<li data-if="sum.gk_${g.key}.n">${g.art ? `<img data-a="food-art/${g.art}.webp" alt="">` : ""}<span>${g.name}<small>${g.qty}</small><small data-if="on.${g.key}">Already on your list</small><small data-if="off.${g.key}">You took this off</small></span></li>`).join("")}</ul>
<p class="lab">Things we don't price, like granola or potatoes, aren't added. Foods you put in your pantry are skipped.</p>
<a class="link" href="#shop-customize">Change the plan</a><div hidden>${rows}</div>
<div class="foot"><a class="btn" data-if="${count} gt 0" href="#shop" data-set="${buy.map((g) => `add.${g.key}=$sum.gk_${g.key}.n`).join(";")}" data-toast="Added to your list">Add to my list</a><a class="btn alt" data-if="${count} lt 1" href="#shop-build-meals">Choose meals again</a></div>`,
    css: `.big{display:flex;align-items:flex-start;margin:10px 0 14px!important}.big b{font:800 36cqw/.8 var(--display);font-stretch:50%}.big small{font:800 13cqw/1 var(--display);font-stretch:60%;color:var(--text-muted);margin-right:4px}.say{font:500 16px/1.35 var(--text)}.say b{font-weight:700}.vd{font:600 16px/1.35 var(--text);margin-top:6px!important}.over{color:var(--danger)}ul{display:grid;grid-template-columns:1fr 1fr;column-gap:12px;margin:20px 0 12px!important}li{display:flex;align-items:center;gap:10px;min-height:68px;border-top:1px solid var(--border);font:600 14px/1.25 var(--text)}li img{width:48px;height:48px;object-fit:contain;flex:none}li small{display:block;font:400 12px/1.3 var(--text);color:var(--text-muted)}.link{align-self:flex-start;margin-top:8px}`,
  };

  S["shop-customize"] = {
    lead: "A tick grid, days down and the five meals across",
    html: `<div class="top">${ib("shop-preview", "ArrowLeft", "Back", "data-back")}<button class="chip" data-set="${days.flatMap(([d]) => slotNames.map(([s]) => `s.x.${d}.${s}=`)).join(";")}">Tick every meal</button></div><h1 class="t2">Change the plan</h1><p class="lab sub">Untick a meal to leave its food off.</p>
<div class="hd" aria-hidden="true"><span></span>${["Break&shy;fast", "Snack", "Lunch", "Snack", "Dinner"].map((l) => `<span>${l}</span>`).join("")}</div>
${days.map(([d, long, n], i) => `<div class="row"${span(i) ? ` data-if="${span(i)}"` : ""}><p><b>${n}</b>${d}</p>${slotNames.map(([s, l]) => `${i ? "" : `<em data-if="ate.${s}" aria-label="${l} already eaten">Ate</em>`}<button${i ? "" : ` data-if="!ate.${s}"`} data-toggle="s.x.${d}.${s}" data-on="!s.x.${d}.${s}" aria-label="${l}, ${long}">${icon("Check", 22)}</button>`).join("")}</div>`).join("")}
<div class="foot"><a class="btn" href="#shop-preview" data-back>Use these meals</a></div>`,
    css: `.sub{margin:8px 0 16px!important}.hd,.row{display:grid;grid-template-columns:44px repeat(5,minmax(0,1fr));gap:4px;align-items:center}.hd{font:500 12px/1.2 var(--text);color:var(--text-muted);text-align:center;margin-bottom:6px}.row{margin-bottom:4px}.row p{font:500 12px/1.2 var(--text);color:var(--text-muted)}.row p b{display:block;font:800 32px/1 var(--display);font-stretch:55%;color:var(--fg)}.row button,.row em{height:72px;border-radius:var(--r-sm);display:grid;place-items:center;background:var(--raised);color:transparent}.row [aria-pressed=true]{background:var(--fg);color:var(--on-light)}.row em{font:500 12px/1 var(--text);font-style:normal;color:var(--text-muted);background:none}`,
  };
  return S;
};
