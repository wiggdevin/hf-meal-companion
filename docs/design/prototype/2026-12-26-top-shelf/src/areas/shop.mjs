// Shop: the list, building it, the walk, plan, pantry and stores. Prices are samples. Store names are made up.
export const state = {
  "s.aisle": "Protein", "s.budget": "75", "s.span": "3", "s.mi": "0", "s.listname": "This week", "s.store": "Corner Market",
  "s.order": "PRN", "s.walk": "1", "s.have": "0", "s.unit": "g", "s.zip": "12345", "s.found": "1", "s.way": "Pickup", "s.area": "home",
};
const aisles = { P: "Protein", R: "Produce", N: "Pantry" };
const orders = ["PRN", "PNR", "RPN", "RNP", "NPR", "NRP"];
const stores = [["Bay Grocery", "55.75", "2.1"], ["Corner Market", "58.08", "0.4"], ["Harvest Foods", "61.40", "1.2"]];
// Extras a person can add by hand or from their foods: key, name, cut-out.
const extras = [["banana", "Bananas", "banana"], ["oats", "Oats", "oatmeal-cooked"], ["avocado", "Avocado", "avocado"], ["bread", "Bread", "whole-wheat-bread"], ["almonds", "Almonds", "almonds"], ["butter", "Butter", "butter"], ["apple", "Apples", "apple-with-skin"], ["tofu", "Tofu", "tofu-firm"], ["cod", "Cod", "cod-cooked"], ["turkey", "Turkey", "turkey-breast-roasted"], ["beef", "Ground beef", "ground-beef-90-10-cooked"], ["pork", "Pork loin", "pork-tenderloin-roasted"], ["tuna", "Tuna", "tuna-canned-in-water-light"], ["cottage", "Cottage cheese", null], ["potato", "Potatoes", "potato-baked-with-skin"], ["sweet", "Sweet potato", "sweet-potato-baked"], ["quinoa", "Quinoa", "quinoa-cooked"], ["brown", "Brown rice", "brown-rice-cooked"], ["lentils", "Lentils", "lentils-cooked"], ["chickpeas", "Chickpeas", "chickpeas-cooked"], ["beans", "Black beans", "black-beans-cooked"], ["green", "Green beans", "green-beans-cooked"], ["edamame", "Edamame", "edamame-cooked"], ["tortilla", "Tortillas", "corn-tortilla"], ["oil", "Olive oil", "olive-oil"], ["pb", "Peanut butter", "peanut-butter"], ["seeds", "Pumpkin seeds", "pumpkin-seeds"]].filter((x) => x[2]);
const clean = (l) => l.split(",")[0].replace(/^(ready-to-eat|drained canned|cooked|roasted) (cooked |roasted )?/, "").replace(/^./, (c) => c.toUpperCase());

export default ({ icon, photo, cut, pet, ib, nav, cap, cart, recipes, cutOf }) => {
  const S = {};
  const money = (n) => `$${n.toFixed(2)}`;
  const byAisle = (a) => cart.filter((c) => c[5] === a);
  const gotAll = (a) => byAisle(a).map((c) => `got.${c[0]}`).join("&");
  const back = (to = "shop", i = "ArrowLeft", label = "Back") => ib(to, i, label, "data-back");

  // The shelf: the picked look, with every product ticking off for real.
  const prod = ([id, name, qty, price, art]) => `<article><button class="pic" data-toggle="got.${id}" data-on="got.${id}" aria-label="${name}: in the cart">${cut(art, "")}<i>${icon("Check", 20)}</i></button>${id === "salmon" ? `<a class="nm" href="#shop-item"><h3>${name}</h3>${icon("ChevronRight", 18)}</a>` : `<span class="nm"><h3>${name}</h3></span>`}<p>${qty}<b>${money(price)}</b></p></article>`;
  const planned = recipes.map((r) => {
    const buy = r.lines.filter(([l]) => !/^water$|olive oil/.test(l));
    return `<section class="rg" data-if="plan.${r.id}"><h2>For ${r.name}</h2><ul>${buy.map(([l, g], i) => { const c = cutOf(l); return `<li><button data-toggle="s.r.${r.id}.${i}" data-on="s.r.${r.id}.${i}"><span class="th">${c ? cut(c, "") : ""}</span><span class="w">${clean(l)}</span><b>${g} ${/milk/.test(l) ? "ml" : "g"}</b><i>${icon("Check", 18)}</i></button></li>`; }).join("")}</ul></section>`;
  }).join("");
  S.shop = {
    html: `<div class="top"><h1 class="t3">Shop</h1><a class="chip" href="#shop-add">${icon("Plus", 16)}Add</a></div>
${planned}
<div class="ais">${["Produce", "Protein", "Pantry"].map((a) => `<button class="chip" data-set="s.aisle=${a}" data-on="s.aisle=${a}">${a}<span data-if="${gotAll(a)}" aria-label="all in the cart">${icon("Check", 16)}</span></button>`).join("")}</div>
${["Produce", "Protein", "Pantry"].map((a) => `<div class="shelf" data-if="s.aisle=${a}">${byAisle(a).map(prod).join("")}</div>`).join("")}
<ul class="mine">${extras.map(([k, n, c]) => `<li data-if="s.add.${k}">${cut(c, "")}<span>${n}</span><button aria-label="Take ${n} off the list" data-toggle="s.add.${k}">${icon("X", 20)}</button></li>`).join("")}<li data-if="s.custom&s.newitem"><i></i><span data-text="s.newitem"></span><button aria-label="Take your item off the list" data-set="s.custom=;s.newitem=">${icon("X", 20)}</button></li></ul>
<p class="lab smp">Sample prices. Your store may charge more or less.</p>
<div class="doors"><a class="d1" href="#shop-plan">${photo("pasta", "")}<b>Plan the week</b></a><a class="d2" href="#pantry"><span>${cut("egg-whole-large", "")}${cut("oatmeal-cooked", "")}</span><b>Pantry</b></a><a class="d3" href="#stores"><em>${money(55.75)}</em><span>lowest of 3 stores</span><b>Stores</b></a></div>
<a class="build" href="#shop-build-budget"><b>Build a new list</b><span>From the days you pick</span>${icon("ArrowRight", 24)}</a>
<ul class="more">${[["shop-lists", "Saved lists"], ["shop-budget", "Budget"], ["shop-prices", "Prices"], ["shop-sections", "Aisle order"], ["shop-share", "Share the list"], ["lunch-near", "Lunch nearby"]].map(([h, t]) => `<li><a href="#${h}">${t}</a></li>`).join("")}</ul>
<div class="foot"><div class="cap"><span><span data-text="shopGot">3</span> of ${cart.length}<small>$<span data-text="shopTrip">58.08</span> trip</small></span><a class="go" href="#shop-walk" data-set="s.walk=1" data-if="shopLeft!=0">Start shopping</a><a class="go" href="#shop-done" data-if="shopLeft=0">See receipt</a></div>${nav("shop")}</div>`,
    css: `.rg{margin-bottom:20px;padding:16px 16px 4px;border-radius:32px;background:var(--surface)}.rg h2{font:600 16px/1.3 var(--text)}.rg li button{display:grid;grid-template-columns:44px minmax(0,1fr) auto 28px;gap:10px;align-items:center;width:100%;min-height:56px;text-align:left;border-top:1px solid var(--border)}.rg li:first-child button{border:0}.th img{width:44px;height:44px;object-fit:contain}.w{font:600 14px/1.25 var(--text)}.rg b{font:500 14px/1 var(--text);color:var(--soft)}.rg i{width:28px;height:28px;border-radius:99px;border:2px solid var(--primary);background:var(--background);display:grid;place-items:center;color:var(--on-primary)}.rg i svg{opacity:0}.rg [aria-pressed=true] i{background:var(--primary)}.rg [aria-pressed=true] svg{opacity:1}.rg [aria-pressed=true] .w{text-decoration:line-through;color:var(--soft)}
.ais{display:flex;gap:8px;margin-bottom:16px}.ais .chip>span{display:inline-flex}
.shelf{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 12px}.pic{position:relative;display:grid;place-items:center;width:100%;height:166px;border-radius:20px;background:var(--surface)}.pic img{width:132px;max-width:82%;height:132px;object-fit:contain;filter:drop-shadow(0 12px 12px rgb(11 11 12/.2));transition:opacity .2s}.pic i{position:absolute;right:8px;bottom:8px;width:44px;height:44px;border-radius:99px;background:var(--background);border:2px solid var(--primary);color:var(--on-primary);display:grid;place-items:center}.pic i svg{opacity:0}.pic[aria-pressed=true] i{background:var(--primary)}.pic[aria-pressed=true] i svg{opacity:1}.pic[aria-pressed=true] img{opacity:.38}
.nm{display:flex;align-items:center;gap:2px;min-height:44px;margin-top:2px}.nm h3{font:600 16px/1.2 var(--text)}.shelf p{display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;padding:0 4px!important;margin-top:-6px!important;font:500 14px/1.3 var(--text);color:var(--soft)}.shelf p b{color:var(--fg)}
.mine{margin-top:16px!important}.mine li{display:grid;grid-template-columns:48px minmax(0,1fr) 44px;gap:12px;align-items:center;min-height:60px;border-top:1px solid var(--border);font:600 16px/1.2 var(--text)}.mine img{width:48px;height:48px;object-fit:contain}.mine button{height:44px;display:grid;place-items:center}
.smp{margin:18px 0 28px!important}
.doors{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:128px 128px;gap:8px}.doors a{position:relative;overflow:hidden;border-radius:20px}.doors b{position:absolute;left:8px;bottom:8px;padding:9px 13px;border-radius:99px;background:var(--background);font:600 16px/1 var(--text)}.d1{grid-row:1/3;background:var(--primary)}.d1 img{width:100%;height:100%;object-fit:cover}.d2{background:var(--surface)}.d2 span{display:flex;justify-content:center;padding-top:10px}.d2 img{width:72px;height:72px;max-width:48%;object-fit:contain}.d3{border:2px solid var(--border);padding:14px 14px 0}.d3 em{display:block;font:300 32px/1 var(--text);font-style:normal;letter-spacing:-.04em}.d3 span{display:block;margin-top:4px;font:500 12px/1.3 var(--text);color:var(--soft)}.d3 b{background:var(--background)}
.build{display:grid;grid-template-columns:minmax(0,1fr) 24px;align-items:center;margin-top:8px;padding:20px 24px;border-radius:32px;background:var(--primary);color:var(--on-primary)!important}.build b{font:600 20px/1.2 var(--text)}.build span{grid-row:2;font:500 14px/1.3 var(--text);color:var(--on-primary-muted)}.build svg{grid-area:1/2/3/3}
.more{display:grid;grid-template-columns:1fr 1fr;column-gap:16px;margin:16px 0 8px!important}.more a{display:flex;align-items:center;min-height:52px;border-bottom:1px solid var(--border);font:600 16px/1.2 var(--text)}`,
  };

  S["shop-add"] = {
    over: "shop",
    html: `<h1 class="t2">Add to your list</h1><input class="ty" data-key="s.newitem" placeholder="Type one thing" aria-label="Item name" autocomplete="off">
<div class="qp">${extras.slice(0, 6).map(([k, n, c]) => `<button data-toggle="s.add.${k}" data-on="s.add.${k}">${cut(c, "")}<span>${n}</span></button>`).join("")}</div>
<a class="link" href="#shop-pick">Pick from your foods</a>
<button class="btn" data-set="s.custom=1" data-close>Add to list</button>`,
    css: `.ty{width:100%;margin:16px 0;padding:6px 0 12px;border:0;border-bottom:3px solid var(--primary);border-radius:0;background:none;outline:0;font:600 28px/1.3 var(--text);letter-spacing:-.03em;color:inherit}.ty::placeholder{color:var(--text-muted);opacity:1}.qp{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.qp button{display:grid;justify-items:center;gap:2px;padding:8px 4px 10px;border-radius:20px;background:var(--surface);font:600 14px/1.2 var(--text)}.qp img{width:60px;height:60px;object-fit:contain}.qp [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.link{margin:8px 0}.btn{width:100%}`,
  };

  S["shop-pick"] = {
    html: `<div class="top">${back()}<h1 class="t3">Pick from your foods</h1><a class="ib" href="#foods" aria-label="Manage your foods">${icon("SlidersHorizontal", 22)}</a></div>
<div class="grid">${extras.map(([k, n, c]) => `<button data-toggle="s.add.${k}" data-on="s.add.${k}">${cut(c, "")}<span>${n}</span><i>${icon("Check", 14)}</i></button>`).join("")}</div>
<div class="foot"><a class="btn" href="#shop" data-back data-toast="List updated">Add to my list</a></div>`,
    css: `.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:2px}.grid button{position:relative;display:grid;justify-items:center;align-content:start;min-height:108px;padding:8px 2px;border-radius:20px;text-align:center;font:500 12px/1.2 var(--text)}.grid img{width:68px;height:68px;margin-bottom:4px;object-fit:contain;filter:drop-shadow(0 8px 8px rgb(11 11 12/.18))}.grid i{position:absolute;top:6px;right:6px;width:24px;height:24px;border-radius:99px;display:none;place-items:center;background:var(--primary);color:var(--on-primary)}.grid [aria-pressed=true]{background:var(--surface);box-shadow:inset 0 0 0 2px var(--primary)}.grid [aria-pressed=true] i{display:grid}`,
  };

  S["shop-item"] = {
    html: `<div class="hero">${cut("salmon-wild-sockeye-cooked", "Salmon fillet")}<div class="top">${back()}<a class="ib" href="#shop-share" aria-label="Share the list">${icon("Share", 22)}</a></div></div>
<h1 class="t1">Salmon fillet</h1><p class="lab">${money(17.97)} sample price, $11.98 a pound</p>
<div class="nh"><p><span class="lab">You need</span><b>24<small>oz</small></b></p><p><span class="lab">You have</span><b><span data-text="s.have">0</span><small>oz</small></b></p></div>
<div class="st"><button aria-label="You have 8 ounces less" data-step="s.have" data-by="-8" data-min="0">${icon("Minus", 22)}</button><span>${[["0", "Buy all of it"], ["8", "Buy 16 oz more"], ["16", "Buy 8 oz more"], ["24", "You have enough"]].map(([v, t]) => `<em data-if="s.have=${v}">${t}</em>`).join("")}</span><button aria-label="You have 8 ounces more" data-step="s.have" data-by="8" data-max="24">${icon("Plus", 22)}</button></div>
<a class="for" href="#week"><span class="lab">It is for</span><b>Two salmon dinners this week</b>${icon("ChevronRight", 20)}</a>
<a class="for" href="#shop-prices"><span class="lab">Cheaper protein</span><b>Compare price by weight</b>${icon("ChevronRight", 20)}</a>
<div class="foot"><button class="btn" data-toggle="got.salmon" data-on="got.salmon"><span data-if="!got.salmon">Mark as in the cart</span><span data-if="got.salmon">${icon("Check", 20)}</span><span data-if="got.salmon">Take out of the cart</span></button></div>`,
    css: `.hero{position:relative;display:grid;place-items:center;height:330px;margin:calc(var(--top)*-1) -16px 20px;padding-top:40px;background:var(--surface)}.hero>img{width:270px;height:250px;object-fit:contain;filter:drop-shadow(0 24px 20px rgb(11 11 12/.22))}.hero .top{position:absolute;left:16px;right:16px;top:var(--top)}.hero .ib{background:var(--background)}h1{margin-bottom:6px!important}
.nh{display:grid;grid-template-columns:1fr 1fr;margin:20px 0 12px}.nh p+p{padding-left:20px;border-left:1px solid var(--border)}.nh .lab{display:block}.nh b{font:300 72px/1 var(--text);letter-spacing:-.05em}.nh small{font:600 16px/1 var(--text);letter-spacing:0;margin-left:4px;color:var(--soft)}
.st{display:flex;align-items:center;justify-content:space-between;border-radius:99px;background:var(--surface);padding:4px}.st button{width:48px;height:48px;border-radius:99px;background:var(--background);display:grid;place-items:center}.st em{font:600 16px/1.2 var(--text);font-style:normal}
.for{display:grid;grid-template-columns:minmax(0,1fr) 20px;align-items:center;padding:14px 0;border-bottom:1px solid var(--border)}.for b{grid-row:2;font:600 16px/1.3 var(--text)}.for svg{grid-area:1/2/3/3}.foot button.btn{width:calc(100% - 16px)}`,
  };

  // The walk: black, giant words, one aisle at a time, in the order set on Aisle order.
  const walkBlock = (order, i) => {
    const a = aisles[order[i]], next = aisles[order[i + 1]];
    return `<section data-if="s.order=${order}&s.walk=${i + 1}"><div class="seg">${[0, 1, 2].map((n) => `<i${n <= i ? ` class="on"` : ""}></i>`).join("")}</div><p class="lab">Aisle ${i + 1} of 3</p><h2>${a}</h2>
<ul>${byAisle(a).map(([id, name, qty, , art]) => `<li><button data-toggle="got.${id}" data-on="got.${id}"><span><b>${name}</b><small>${qty}</small></span>${cut(art, "")}<i>${icon("Check", 24)}</i></button></li>`).join("")}</ul>
<p class="lab then">${next ? `Then ${next.toLowerCase()}, ${byAisle(next).length} ${byAisle(next).length === 1 ? "item" : "items"}` : "This is the last aisle"}</p></section>`;
  };
  const walkActs = (order, i) => `<div class="acts" data-if="s.order=${order}&s.walk=${i + 1}">${i ? `<button class="btn white prev" data-set="s.walk=${i}" aria-label="Go back one aisle">${icon("ArrowLeft", 22)}</button>` : ""}${order[i + 1] ? `<button class="go" data-set="s.walk=${i + 2}">Go to next aisle</button>` : `<a class="go" href="#shop-done">Finish shopping</a>`}</div>`;
  S["shop-walk"] = {
    tone: "black",
    html: `<div class="top">${back("shop", "X", "Leave the store view")}<h1 class="lab">In the store: <span data-text="s.store">Corner Market</span></h1><span class="ct"><span data-text="shopGot">3</span>/${cart.length}</span></div>${orders.map((o) => [0, 1, 2].map((i) => walkBlock(o, i)).join("")).join("")}<div class="foot">${orders.map((o) => [0, 1, 2].map((i) => walkActs(o, i)).join("")).join("")}</div>`,
    css: `section{display:flex;flex-direction:column;flex:1 0 auto}.ct{min-width:44px;text-align:right;font:600 16px/1 var(--text)}.seg{display:flex;gap:6px;margin-bottom:20px}.seg i{flex:1;height:6px;border-radius:9px;background:var(--track)}.seg i.on{background:var(--yellow)}h2{font:600 64px/1 var(--text);letter-spacing:-.045em;margin:4px 0 12px!important}
li button{display:grid;grid-template-columns:minmax(0,1fr) 64px 48px;gap:8px;align-items:center;width:100%;min-height:104px;text-align:left;color:inherit;border-top:1px solid var(--track)}li b{display:block;font:600 28px/1.1 var(--text);letter-spacing:-.03em}li small{display:block;margin-top:4px;font:500 16px/1.2 var(--text);color:var(--soft)}li img{width:64px;height:64px;object-fit:contain}li i{width:48px;height:48px;border-radius:99px;border:2px solid var(--on-primary);display:grid;place-items:center}li i svg{opacity:0}li [aria-pressed=true] i{background:var(--yellow);border-color:var(--yellow);color:var(--text-primary)}li [aria-pressed=true] svg{opacity:1}li [aria-pressed=true] b{text-decoration:line-through;color:var(--soft)}li [aria-pressed=true] img{opacity:.35}
.then{padding:16px 0!important;border-top:1px solid var(--track)}.acts{display:flex;gap:8px}.acts .go{flex:1}.prev{width:72px;padding:0}`,
  };

  S["shop-done"] = {
    tone: "grey",
    html: `<div class="top">${ib("shop", "X", "Close")}<a class="ib" href="#shop-budget" aria-label="See your budget">${icon("Wallet", 22)}</a></div><h1 class="t1">Shopping done</h1>
<div class="slip"><p class="hd"><b data-text="s.store">Corner Market</b><span>Saturday, December 26</span></p>
<ul>${cart.map(([id, name, qty, price]) => `<li data-if="got.${id}"><span>${name}<small>${qty}</small></span><i></i><b>${money(price)}</b></li>`).join("")}</ul>
<p class="tot"><span><span data-text="shopGot">3</span> of ${cart.length} items</span><b>$<span data-text="shopSpent">12.97</span></b></p>
<div class="left" data-if="shopLeft!=0"><p class="lab">Still on your list</p><p>${cart.map(([id, name]) => `<span data-if="!got.${id}">${name}</span>`).join("")}</p></div>
<p class="lab">Sample prices. This is not a store receipt.</p></div>
<div class="foot"><a class="btn" href="#pantry" data-set="s.stocked=1" data-toast="Added to your pantry">Put it in my pantry</a><a class="btn white" href="#shop">Go back to the list</a></div>`,
    css: `.slip{margin-top:20px;padding:24px 20px;border-radius:20px;background:var(--background)}.hd{display:flex;flex-direction:column;padding-bottom:16px!important;border-bottom:2px solid var(--primary)}.hd b{font:600 20px/1.3 var(--text)}.hd span{font:500 14px/1.3 var(--text);color:var(--soft)}li{display:flex;align-items:baseline;gap:8px;padding-top:14px;font:600 16px/1.2 var(--text)}li small{display:block;font:500 12px/1.3 var(--text);color:var(--soft)}li i{flex:1;border-bottom:2px dotted var(--border)}li b{font:500 16px/1 var(--text)}
.tot{display:flex;justify-content:space-between;align-items:flex-end;gap:8px;margin:18px 0!important;padding-top:14px!important;border-top:2px solid var(--primary);font:600 16px/1.3 var(--text)}.tot>b{font:300 48px/.95 var(--text);letter-spacing:-.045em}.left{margin-bottom:16px}.left p+p{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px!important}.left p+p span{padding:8px 12px;border-radius:99px;background:var(--surface);font:600 14px/1 var(--text)}`,
  };

  // Building a list: budget, days, meals, stores, preview.
  const steps = (n, to) => `<div class="top">${ib(to, n === 1 ? "X" : "ArrowLeft", n === 1 ? "Close" : "Back", "data-back")}<div class="seg" role="img" aria-label="Step ${n} of 5">${[1, 2, 3, 4, 5].map((i) => `<i${i <= n ? ` class="on"` : ""}></i>`).join("")}</div></div>`;
  const segCss = `.seg{flex:1;display:flex;gap:6px;margin-left:8px}.seg i{flex:1;height:6px;border-radius:9px;background:var(--border)}.seg i.on{background:var(--primary)}`;
  S["shop-build-budget"] = {
    html: `${steps(1, "shop")}<h1 class="t1">Set a budget</h1><p class="soft say">We track the list against this number.</p>
<div class="dial"><button aria-label="5 dollars less" data-step="s.budget" data-by="-5" data-min="25" data-set="s.nobudget=">${icon("Minus", 28)}</button><p><small>$</small><b data-text="s.budget">75</b></p><button aria-label="5 dollars more" data-step="s.budget" data-by="5" data-max="200" data-set="s.nobudget=">${icon("Plus", 28)}</button></div>
<div class="pre">${[50, 75, 100, 150].map((n) => `<button data-set="s.budget=${n};s.nobudget=" data-on="s.budget=${n}">$${n}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#shop-build">Choose the days</a><a class="btn soft" href="#shop-build" data-set="s.nobudget=1">Skip the budget</a></div>`,
    css: `${segCss}.say{margin-top:10px!important}.dial{display:grid;grid-template-columns:56px minmax(0,1fr) 56px;align-items:center;margin:auto 0}.dial button{width:56px;height:56px;border-radius:99px;background:var(--surface);display:grid;place-items:center}.dial p{display:flex;justify-content:center;align-items:flex-start}.dial b{font:300 112px/1 var(--text);letter-spacing:-.06em;font-variant-numeric:tabular-nums}.dial small{margin-top:16px;font:500 28px/1 var(--text);color:var(--soft)}@media(max-width:360px){.dial b{font-size:88px}}
.pre{display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--border);border-bottom:1px solid var(--border);margin-bottom:auto}.pre button{min-height:64px;text-align:center;font:500 20px/1 var(--text);color:var(--text-muted)}.pre [aria-pressed=true]{color:var(--text-primary);font-weight:700;box-shadow:inset 0 -4px 0 var(--primary)}`,
  };

  const days = [["Sat", "26", "dinner"], ["Sun", "27", "w.Sun"], ["Mon", "28", "w.Mon"], ["Tue", "29", "w.Tue"], ["Wed", "30", "w.Wed"], ["Thu", "31", "w.Thu"], ["Fri", "1", "w.Fri"]];
  const spans = [["3", "3 days"], ["5", "5 days"], ["7", "Whole week"]];
  S["shop-build"] = {
    html: `${steps(2, "shop-build-budget")}<h1 class="t1">Build my list</h1>
<div class="sp">${spans.map(([v, l]) => `<button data-set="s.span=${v}" data-on="s.span=${v}">${l}</button>`).join("")}</div>
<ol>${days.map(([d, n, key], i) => `<li${i > 4 ? ` data-if="s.span=7"` : i > 2 ? ` data-if="s.span!=3"` : ""}><time><small>${d}</small>${n}</time><span><b data-text="${key === "dinner" ? "dinner.name" : `${key}.name`}"></b><small>${d === "Sat" ? "Dinner, 2 meals left today" : "Dinner and 4 more meals"}</small></span><span class="vis" data-vis="${key}"></span></li>`).join("")}</ol>
${[["3", "12", "6"], ["5", "22", "9"], ["7", "32", "13"]].map(([v, m, f]) => `<div class="tl" data-if="s.span=${v}"><p><b>${m}</b><span>meals to cover</span></p><p><b>${f}</b><span>pounds of food</span></p></div>`).join("")}
<div class="foot"><a class="btn" href="#shop-build-meals" data-set="s.mi=0">Choose the meals</a></div>`,
    css: `${segCss}.sp{display:grid;grid-template-columns:repeat(3,1fr);margin:20px 0 8px;padding:4px;border-radius:99px;background:var(--surface)}.sp button{min-height:48px;text-align:center;border-radius:99px;font:600 14px/1 var(--text)}.sp [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}
li{display:grid;grid-template-columns:44px minmax(0,1fr) 64px;gap:14px;align-items:center;min-height:84px;border-bottom:1px solid var(--border)}time{font:300 32px/1 var(--text);letter-spacing:-.04em;text-align:center}time small{display:block;font:600 12px/1.4 var(--text);letter-spacing:0;color:var(--soft)}li b{display:block;font:600 16px/1.25 var(--text)}li span small{display:block;margin-top:2px;font:500 14px/1.3 var(--text);color:var(--soft)}li .vis{width:64px;height:64px;border-radius:99px}li .vis.cuts>img{max-width:52%;margin:0 -4%}
.tl{display:grid;grid-template-columns:1fr 1fr;margin-top:20px}.tl b{display:block;font:300 56px/1 var(--text);letter-spacing:-.045em}.tl span{font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  const sug = [["salmon", "Salmon with lemon", "Dinner, Sunday", "560 kcal, 40 g protein"], ["rice-bowl", "Chicken rice bowl", "Lunch, twice", "613 kcal, 52 g protein"], ["oats-porridge", "Oats and berries", "Breakfast, 3 times", "434 kcal, 24 g protein"], ["tofu", "Crispy tofu and rice", "Dinner, Monday", "528 kcal, 27 g protein"], ["yogurt-fruit", "Yogurt and fruit", "Snack, 3 times", "278 kcal, 22 g protein"]];
  S["shop-build-meals"] = {
    html: `${steps(3, "shop-build")}<div class="hh"><h1 class="t3">Meals for these days</h1><a class="link" href="#shop-build-stores" data-set="${sug.map((_, i) => `s.k${i}=1`).join(";")};s.mi=0">Keep all</a></div>
${sug.map(([p, n, when, facts], i) => `<div class="card" data-if="s.mi=${i}"><div class="ph">${photo(p, n)}<span>${when}</span></div><h2 class="t2">${n}</h2><p class="soft">${facts}</p>
<div class="yn">${[["0", "X", "Skip", "btn soft"], ["1", "Check", "Keep", "btn"]].map(([v, ic, t, c]) => i < 4 ? `<button class="${c}" data-set="s.k${i}=${v};s.mi=${i + 1}">${icon(ic, 22)}${t}</button>` : `<a class="${c}" href="#shop-build-stores" data-set="s.k${i}=${v};s.mi=0">${icon(ic, 22)}${t}</a>`).join("")}</div></div>`).join("")}
<div class="trk">${sug.map(([p, n], i) => `<button data-set="s.mi=${i}" data-on="s.mi=${i}" aria-label="Look at ${n}">${photo(p, "")}<i data-if="s.k${i}=1">${icon("Check", 14)}</i><i class="no" data-if="s.k${i}=0">${icon("X", 14)}</i></button>`).join("")}</div>
<div class="foot"></div>`,
    css: `${segCss}.hh{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-8px 0 8px}.ph{position:relative;height:min(46vh,380px);border-radius:32px;overflow:hidden}.ph img{width:100%;height:100%;object-fit:cover}.ph span{position:absolute;left:12px;top:12px;padding:10px 14px;border-radius:99px;background:var(--background);font:600 14px/1 var(--text)}.card h2{margin:14px 0 2px!important}.yn{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px}
.trk{display:flex;justify-content:center;gap:8px;margin-top:16px}.trk button{position:relative;width:48px;height:48px;border-radius:99px;padding:3px}.trk img{width:100%;height:100%;border-radius:99px;object-fit:cover}.trk [aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--primary)}.trk i{position:absolute;right:-2px;bottom:-2px;width:20px;height:20px;border-radius:99px;background:var(--primary);color:var(--on-primary);display:grid;place-items:center}.trk i.no{background:var(--border);color:var(--text-primary)}`,
  };

  S["shop-build-stores"] = {
    html: `${steps(4, "shop-build-meals")}<h1 class="t1">Where will you shop?</h1>
<label class="nm"><span class="lab">Name this list</span><input data-key="s.listname" aria-label="List name"></label>
<div class="signs">${[stores[1], stores[2], stores[0]].map(([n, t, mi]) => `<button data-set="s.store=${n}" data-on="s.store=${n}"><b>${n}</b><span>${mi} miles</span><em>$${t}</em></button>`).join("")}</div>
<p class="lab">Totals are sample prices.</p><a class="link" href="#stores-near">Find stores near you</a>
<div class="foot"><a class="btn" href="#shop-preview">Check my list</a></div>`,
    css: `${segCss}.nm{display:block;margin:24px 0 20px}.nm input{display:block;width:100%;height:48px;padding:0;border:0;border-bottom:3px solid var(--primary);background:none;outline:0;font:600 28px/1.3 var(--text);letter-spacing:-.03em;color:inherit}
.signs{display:grid;gap:8px;margin-bottom:8px}.signs button{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;padding:20px;border-radius:20px;text-align:left;background:var(--surface)}.signs b{font:600 20px/1.2 var(--text)}.signs span{grid-row:2;font:500 14px/1.3 var(--text);color:var(--soft)}.signs em{grid-area:1/2/3/3;align-self:center;font:300 28px/1 var(--text);font-style:normal;letter-spacing:-.03em}.signs [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.signs [aria-pressed=true] span{color:var(--on-primary-muted)}`,
  };

  S["shop-preview"] = {
    html: `${steps(5, "shop-build-stores")}<h1 class="t1">Before you accept</h1><p class="soft sub"><span data-text="s.listname">This week</span> at <span data-text="s.store">Corner Market</span></p>
<h2 class="t3">${cart.length} groceries to add</h2><ul class="g">${cart.map(([, name, qty, , art]) => `<li>${cut(art, "")}<b>${name}</b><small>${qty}</small></li>`).join("")}</ul>
<p class="sum">${stores.map(([n, t]) => `<span data-if="s.store=${n}">Sample total<b>$${t}</b></span>`).join("")}<span data-if="s.store=Hillside Pantry">Sample total<b>${money(58.08)}</b></span><span data-if="!s.nobudget">Your budget<b>$<span data-text="s.budget">75</span></b></span></p>
<div class="hole" data-if="!s.fill"><h2 class="t3">Monday snack is still empty</h2><p class="lab">Pick one, or leave it empty.</p><div>${["Yogurt and fruit", "Nuts and fruit"].map((n) => `<button class="chip" data-set="s.fill=${n}">${n}</button>`).join("")}</div></div>
<div class="hole done" data-if="s.fill"><h2 class="t3">Monday snack is filled</h2><p class="lab" data-text="s.fill"></p><button class="link" data-set="s.fill=">Undo</button></div>
<a class="link" href="#shop-customize">Change the plan</a>
<div class="foot"><a class="btn" href="#shop" data-set="s.saved=1" data-toast="List saved">Accept this list</a></div>`,
    css: `${segCss}.sub{margin:8px 0 20px!important}.g{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 6px;margin-top:12px!important;text-align:center}.g img{width:100%;height:64px;object-fit:contain}.g b{display:block;margin-top:4px;font:600 12px/1.25 var(--text)}.g small{display:block;font:500 12px/1.3 var(--text);color:var(--soft)}
.sum{display:flex;gap:32px;margin:20px 0!important;padding:16px 0!important;border-block:1px solid var(--border);font:500 14px/1.3 var(--text);color:var(--soft)}.sum span>b{display:block;font:300 36px/1.1 var(--text);letter-spacing:-.04em;color:var(--fg)}
.hole{padding:20px;border:2px dashed var(--text-muted);border-radius:32px;margin-bottom:8px}.hole div{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.done{border:2px solid var(--primary)}`,
  };

  const cdays = [["Sat", "26"], ["Sun", "27"], ["Mon", "28"], ["Tue", "29"], ["Wed", "30"]];
  S["shop-customize"] = {
    html: `<div class="top">${back("shop-preview")}<h1 class="t3">Change the plan</h1><button class="ib" aria-label="Include every meal" data-set="${["breakfast", "snack1", "lunch", "snack2", "dinner"].map((s) => cdays.map(([d]) => `s.x.${s}.${d}=`).join(";")).join(";")}">${icon("RotateCcw", 22)}</button></div>
<p class="soft">Tap a box to leave that meal off the list.</p>
<div class="hdr">${cdays.map(([d, n]) => `<span><small>${d}</small>${n}</span>`).join("")}</div>
${[["breakfast", "Breakfast"], ["snack1", "Morning snack"], ["lunch", "Lunch"], ["snack2", "Afternoon snack"], ["dinner", "Dinner"]].map(([s, l]) => `<h2>${l}</h2><div class="row">${cdays.map(([d]) => `<button data-toggle="s.x.${s}.${d}" data-on="!s.x.${s}.${d}" aria-label="${l}, ${d}">${icon("Check", 20)}</button>`).join("")}</div>`).join("")}
<div class="foot"><a class="btn" href="#shop-preview" data-back data-toast="Plan updated">Save the plan</a></div>`,
    css: `.hdr,.row{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}.hdr{margin:20px 0 4px;text-align:center;font:300 28px/1 var(--text);letter-spacing:-.03em}.hdr small{display:block;font:600 12px/1.4 var(--text);letter-spacing:0;color:var(--soft)}h2{margin:14px 0 6px!important;font:600 14px/1.3 var(--text)}.row button{height:52px;border-radius:12px;background:var(--surface);display:grid;place-items:center;color:var(--on-primary)}.row svg{opacity:0}.row [aria-pressed=true]{background:var(--primary)}.row [aria-pressed=true] svg{opacity:1}`,
  };

  // Aisle order: every order is drawn, only the chosen one shows.
  S["shop-sections"] = {
    html: `<div class="top">${back()}</div><h1 class="t1">Aisle order</h1><p class="soft sub">Put them in the order you walk the store.</p>
${orders.map((o) => `<ol data-if="s.order=${o}">${[...o].map((c, i) => { const a = aisles[c], up = i ? o.slice(0, i - 1) + o[i] + o[i - 1] + o.slice(i + 1) : ""; return `<li><p><strong>${i + 1}. ${a}</strong><small>${byAisle(a).map((x) => x[1]).join(", ")}</small></p>${i ? `<button aria-label="Move ${a} up" data-set="s.order=${up}">${icon("ArrowUp", 22)}</button>` : ""}<div>${byAisle(a).map((x) => cut(x[4], "")).join("")}</div></li>`; }).join("")}</ol>`).join("")}
<div class="foot"><a class="btn" href="#shop-walk" data-set="s.walk=1">Walk the store</a></div>`,
    css: `.sub{margin:10px 0 16px!important}li{display:grid;grid-template-columns:minmax(0,1fr) 48px;align-items:start;gap:0 8px;margin-bottom:20px}strong{display:block;font:600 28px/1.1 var(--text);letter-spacing:-.03em}small{display:block;margin-top:4px;font:500 14px/1.35 var(--text);color:var(--soft)}li button{width:48px;height:48px;border-radius:99px;background:var(--surface);display:grid;place-items:center}li>div{grid-column:1/3;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));align-items:end;margin-top:8px;padding:0 4px 2px;border-bottom:10px solid var(--border)}li img{width:100%;height:84px;object-fit:contain;filter:drop-shadow(0 10px 8px rgb(11 11 12/.2))}`,
  };

  S["shop-lists"] = {
    html: `<div class="top">${back()}</div><h1 class="t1">Saved lists</h1>
<div class="stack"><a class="a" href="#shop-empty"><b>Weekend extras</b><span>Nothing on it yet</span></a><a class="b" href="#shop-preview"><b>Holiday brunch</b><span>6 items, saved Tuesday</span></a><a class="c" href="#shop"><b data-text="s.listname">This week</b><span><span data-text="shopGot">3</span> of ${cart.length} in the cart at <span data-text="s.store">Corner Market</span></span><span class="art">${cart.map((c) => cut(c[4], "")).join("")}</span></a></div>
<div class="foot"><a class="btn" href="#shop-build-budget">Build a new list</a></div>`,
    css: `.stack{margin-top:32px}.stack a{display:block;position:relative;padding:24px 24px 60px;border-radius:32px 32px 0 0;box-shadow:0 -12px 24px -12px rgb(11 11 12/.2)}.stack a+a{margin-top:-28px}.stack b{display:block;font:600 28px/1.1 var(--text);letter-spacing:-.03em}.stack span{display:block;margin-top:4px;font:500 14px/1.35 var(--text)}.stack span span{display:inline}.a{background:var(--surface)}.b{background:var(--border)}.stack a.c{background:var(--primary);color:var(--on-primary);border-radius:32px;padding-bottom:16px}.stack .art{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px 4px;margin-top:28px}.stack .art img{display:block;width:100%;height:76px;object-fit:contain}`,
  };

  S["shop-share"] = {
    over: "shop",
    html: `<h1 class="t2">Share your list</h1><p class="soft sub">This is exactly what gets copied.</p>
<div class="txt" role="group" tabindex="0" aria-label="The text that gets copied"><p><b data-text="s.listname">This week</b></p>${["Protein", "Produce", "Pantry"].map((a) => `<p class="h">${a}</p>${byAisle(a).map(([id, n, q]) => `<p data-if="!got.${id}">- ${n}, ${q}</p><p data-if="got.${id}" class="x">- ${n}, ${q} (got it)</p>`).join("")}`).join("")}<p data-if="s.rules" class="h">Food rules: none set</p></div>
<div class="rl"><span>Add my food rules<small>This can show allergies or diet.</small></span><button class="sw" data-toggle="s.rules" data-on="s.rules" aria-label="Add my food rules"></button></div>
<button class="btn" data-toast="List copied" data-close>${icon("Copy", 20)}Copy the list</button>`,
    css: `.sub{margin:6px 0 14px!important}.txt{max-height:300px;overflow:auto;padding:18px 20px;border-radius:20px;background:var(--surface);font:500 14px/1.7 var(--text)}.h{margin-top:10px!important;font-weight:700}.x{color:var(--soft)}.rl{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:14px 0;font:600 16px/1.3 var(--text)}small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}.btn{width:100%}`,
  };

  // Spent against budget: one straight bar, a segment per item in the cart, to scale for every budget step.
  const budgets = Array.from({ length: 36 }, (_, i) => 25 + i * 5);
  const shade = { Protein: "p", Produce: "r", Pantry: "n" };
  S["shop-budget"] = {
    html: `<div class="top">${back()}</div><h1 class="lab">Budget</h1>
<p class="big"><b>$<span data-text="shopSpent">12.97</span></b><span data-if="!s.nobudget">in the cart, of $<span data-text="s.budget">75</span></span><span data-if="s.nobudget">in the cart. No budget set.</span></p>
${budgets.map((b) => `<div class="wide" data-if="s.budget=${b}&!s.nobudget" aria-hidden="true">${cart.map(([id, , , price, , a]) => `<i class="${shade[a]}" data-if="got.${id}" style="--v:${(price / b * 100).toFixed(2)}%"></i>`).join("")}</div><p class="vd" data-if="s.budget=${b}&!s.nobudget">${b >= 58.08 ? `The whole list fits, with ${money(b - 58.08)} to spare.` : `The whole list is ${money(58.08 - b)} over.`}</p>`).join("")}
<ul>${["Protein", "Produce", "Pantry"].map((a) => `<li><i class="${shade[a]}"></i><span>${a}<span class="art">${byAisle(a).map((c) => cut(c[4], "")).join("")}</span></span><b>${money(byAisle(a).reduce((s, c) => s + c[3], 0))}</b></li>`).join("")}</ul>
<div class="adj"><span>Budget<small>Change it in $5 steps</small></span><button aria-label="5 dollars less" data-step="s.budget" data-by="-5" data-min="25" data-set="s.nobudget=">${icon("Minus", 20)}</button><b>$<span data-text="s.budget">75</span></b><button aria-label="5 dollars more" data-step="s.budget" data-by="5" data-max="200" data-set="s.nobudget=">${icon("Plus", 20)}</button></div>
<p class="lab sm">Sample prices.</p>
<div class="foot"><a class="btn soft" href="#shop-prices">Find cheaper swaps</a></div>`,
    css: `.big{margin:4px 0 24px!important}.big b{display:block;font:300 80px/1 var(--text);letter-spacing:-.05em}.big>span{font:500 16px/1.3 var(--text);color:var(--soft)}.wide{display:flex;gap:2px;height:72px;border-radius:20px;overflow:hidden;background:var(--surface)}.wide i{flex:none;width:var(--v)}.p{background:var(--primary)}.r{background:var(--text-muted)}.n{background:var(--border)}.vd{margin:14px 0 24px!important;font:600 20px/1.3 var(--text)}
li{display:flex;align-items:center;gap:12px;min-height:88px;border-top:1px solid var(--border);font:600 16px/1 var(--text)}li i{width:16px;height:16px;flex:none;border-radius:5px}.art{display:flex;gap:4px;margin-top:8px}.art img{width:40px;height:40px;object-fit:contain}li b{margin-left:auto;font-weight:500}
.adj{display:flex;align-items:center;gap:8px;margin-top:20px;padding:8px 8px 8px 20px;border-radius:32px;background:var(--surface)}.adj>span{flex:1;min-width:0;font:600 16px/1.3 var(--text)}.adj small{display:block;font:500 12px/1.3 var(--text);color:var(--soft)}.adj button{width:44px;height:44px;flex:none;border-radius:99px;background:var(--background);display:grid;place-items:center}.sm{margin-top:12px!important}.adj>b{min-width:48px;text-align:center;font:600 16px/1 var(--text)}`,
  };

  const perG = [["White rice", "0.44", 17], ["Broccoli", "0.56", 21], ["Greek yogurt", "0.64", 24], ["Eggs", "0.75", 28], ["Spinach", "1.23", 47], ["Chicken breast", "1.32", 50], ["Blueberries", "1.60", 61], ["Salmon fillet", "2.64", 100]];
  const perP = [["Chicken breast", "1.72", 48], ["Eggs", "1.79", 50], ["Greek yogurt", "1.92", 53], ["Salmon fillet", "3.60", 100]];
  S["shop-prices"] = {
    html: `<div class="top">${back()}</div><h1 class="t1">Prices</h1>
<div class="md"><button data-set="s.unit=g" data-on="s.unit=g">Per 100 g</button><button data-set="s.unit=p" data-on="s.unit=p">Per 30 g protein</button></div>
${[["g", perG, "Cheapest by weight first"], ["p", perP, "Cheapest protein first"]].map(([u, l, t]) => `<div data-if="s.unit=${u}"><p class="lab">${t}</p><ol>${l.map(([n, v, w]) => `<li><span>${n}</span><b>$${v}</b><i style="--v:${w}%"></i></li>`).join("")}</ol></div>`).join("")}
<p class="lab">Sample prices from the last 30 days.</p><div class="foot"><a class="btn soft" href="#stores">Compare stores</a></div>`,
    css: `.md{display:flex;gap:24px;margin:20px 0 16px;border-bottom:1px solid var(--border)}.md button{min-height:48px;text-align:center;font:600 16px/1 var(--text);color:var(--text-muted)}.md [aria-pressed=true]{color:var(--text-primary);box-shadow:inset 0 -3px 0 var(--primary)}
ol{margin:8px 0 16px!important}li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;row-gap:6px;padding:12px 0}li span{font:600 16px/1.2 var(--text)}li b{font:300 28px/1 var(--text);letter-spacing:-.03em}li i{grid-column:1/3;height:8px;width:var(--v);border-radius:9px;background:var(--primary)}li:first-child b{font-weight:700}`,
  };

  // Week, batch, pantry.
  S["shop-plan"] = {
    html: `<div class="top">${back()}<a class="chip" href="#shop-batch">${icon("CookingPot", 16)}Plan batch prep</a></div><h1 class="t1">Plan the week</h1><p class="soft sub">Seven dinners. Tap one to change it.</p>
<ol>${days.map(([d, n, key], i) => `<li><a href="#week"><span class="vis" data-vis="${key}"></span><span class="tx"><small>${i ? d : "Tonight"} ${n}</small><b data-text="${key}.name"></b></span></a></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#shop-build-budget">Shop for these</a>${nav("shop")}</div>`,
    css: `.sub{margin:8px 0 20px!important}li a{display:grid;grid-template-columns:minmax(0,54%) minmax(0,1fr);gap:14px;align-items:end;margin-bottom:-16px}li .vis{height:156px;border-radius:32px;box-shadow:0 0 0 4px var(--background)}li:nth-child(even) a{grid-template-columns:minmax(0,1fr) minmax(0,54%);text-align:right}li:nth-child(even) .vis{order:2}.tx{padding-bottom:28px}.tx small{display:block;font:300 24px/1.2 var(--text);letter-spacing:-.02em;color:var(--soft)}.tx b{display:block;font:600 16px/1.25 var(--text)}li:last-child a{margin-bottom:8px}li .vis.cuts>img{max-width:48%}`,
  };

  S["shop-batch"] = {
    html: `<div class="top">${back("shop-plan")}</div><h1 class="t1">Batch prep</h1><p class="soft sub">One cook, four boxes of lemon chicken and rice.</p>
<div class="pot">${[["chicken-breast-roasted", "600", "Chicken"], ["white-rice-cooked", "720", "Rice"], ["broccoli-cooked", "600", "Broccoli"]].map(([c, g, n]) => `<p>${cut(c, "")}<b>${g}<small>g</small></b><span>${n}</span></p>`).join("")}</div>
<ol class="do"><li><b>1</b>Cook the rice first.</li><li><b>2</b>Roast the chicken and steam the broccoli.</li><li><b>3</b>Split into four boxes and cool.</li></ol>
<h2 class="t3">Pack the boxes</h2><div class="bx">${["Sunday", "Monday", "Tuesday", "Wednesday"].map((d, i) => `<button data-toggle="s.box${i}" data-on="s.box${i}"><b>${d}</b><small data-if="!s.box${i}">Tap when packed</small><small data-if="s.box${i}">Packed</small></button>`).join("")}</div>
<p class="all" data-if="s.box0&s.box1&s.box2&s.box3">All four packed. Eat them within 4 days or freeze them.</p>
<div class="foot"><a class="btn" href="#shop" data-set="plan.lemon-chicken-rice-broccoli=1" data-toast="Added to your list">Add missing to list</a></div>`,
    css: `.sub{margin:8px 0 16px!important}.pot{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));padding:12px 4px 16px;border-radius:32px;background:var(--surface);text-align:center}.pot img{width:100%;height:72px;object-fit:contain}.pot b{display:block;font:300 36px/1.1 var(--text);letter-spacing:-.04em}.pot small{font:600 14px/1 var(--text);margin-left:2px}.pot span{font:500 14px/1.2 var(--text);color:var(--soft)}
.do{margin:12px 0 24px!important}.do li{display:flex;align-items:center;gap:16px;min-height:52px;border-bottom:1px solid var(--border);font:500 16px/1.3 var(--text)}.do b{font:300 28px/1 var(--text)}.bx{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}.bx button{display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start;min-height:104px;padding:14px 16px;border:2px solid var(--primary);border-radius:12px 12px 32px 32px;text-align:left}.bx b{font:600 20px/1.2 var(--text)}.bx small{font:500 14px/1.3 var(--text)}.bx [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.all{margin-top:14px!important;padding:16px 20px!important;border-radius:20px;background:var(--surface);font:600 16px/1.4 var(--text)}`,
  };

  const shelves = [["Running low", [["oil", "Olive oil", "olive-oil", "A splash"], ["oats", "Oats", "oatmeal-cooked", "1 bowl"], ["bread", "Bread", "whole-wheat-bread", "2 slices"]]], ["Enough for now", [["tuna", "Tuna", "tuna-canned-in-water-light", "3 cans"], ["quinoa", "Quinoa", "quinoa-cooked", "2 cups"], ["beans", "Black beans", "black-beans-cooked", "2 cans"]]], ["Plenty", [["lentils", "Lentils", "lentils-cooked", "2 lb"], ["brown", "Brown rice", "brown-rice-cooked", "3 lb"], ["almonds", "Almonds", "almonds", "1 bag"]]]];
  S.pantry = {
    html: `<div class="top">${back()}<a class="chip" href="#pantry-snap">${icon("Camera", 16)}Add by photo</a></div><h1 class="t1">Pantry</h1>
<a class="rc" href="#recall" data-if="!s.recall">${icon("TriangleAlert", 22)}<span><b>Recall notice</b><small>Check your frozen spinach</small></span>${icon("ChevronRight", 20)}</a>
<p class="new" data-if="s.snapped">Your photo foods were added.</p><p class="new" data-if="s.stocked">Your shopping was added.</p>
${shelves.map(([t, items], n) => `<h2 class="t3">${t}</h2><div class="sh${n ? "" : " low"}">${items.map(([k, name, c, q]) => n ? `<a href="#pantry-cook" aria-label="Cook with ${name}">${cut(c, "")}<b>${name}</b><small>${q}</small></a>` : `<button data-toggle="s.add.${k}" data-on="s.add.${k}">${cut(c, "")}<b>${name}</b><small>${q}</small><em data-if="!s.add.${k}">Add to list</em><em data-if="s.add.${k}">On the list</em></button>`).join("")}</div>`).join("")}
<div class="foot"><a class="btn" href="#pantry-cook">Cook what you have</a>${nav("shop")}</div>`,
    css: `.rc{display:grid;grid-template-columns:22px minmax(0,1fr) 20px;gap:14px;align-items:center;margin-top:16px;padding:14px 18px;border-radius:20px;border:2px solid var(--danger)}.rc>svg:first-child{color:var(--danger)}.rc b{display:block;font:600 16px/1.3 var(--text)}.rc small{font:500 14px/1.3 var(--text);color:var(--soft)}.new{margin-top:12px!important;padding:12px 16px!important;border-radius:12px;background:var(--surface);font:600 14px/1.4 var(--text)}
h2{margin:24px 0 0!important}.sh{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-bottom:8px solid var(--border)}.sh>*{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:8px 2px 10px;text-align:center}.sh img{width:100%;height:80px;object-fit:contain;filter:drop-shadow(0 10px 8px rgb(11 11 12/.2))}.sh b{font:600 14px/1.25 var(--text)}.sh small{font:500 12px/1.3 var(--text);color:var(--soft)}.low em{margin-top:8px;display:grid;place-items:center;width:100%;max-width:100px;min-height:36px;border-radius:99px;background:var(--primary);color:var(--on-primary);font:600 12px/1.1 var(--text);font-style:normal}.low [aria-pressed=true] em{background:var(--surface);color:var(--text-primary)}`,
  };

  S["pantry-snap"] = {
    tone: "black",
    html: `<div class="top">${back("pantry", "X", "Close camera")}<a class="ib" href="#pantry-check" aria-label="Choose a photo instead">${icon("Image", 22)}</a></div><h1 class="t2">Photograph your pantry</h1><p class="soft sub">Fit one shelf in the frame.</p>
<div class="view">${[["tuna-canned-in-water-light", "lentils-cooked"], ["banana", "avocado", "apple-with-skin"], ["whole-wheat-bread", "egg-whole-large"]].map((r) => `<p>${r.map((c) => cut(c, "")).join("")}</p>`).join("")}</div>
<div class="foot"><a class="shut" href="#pantry-check" aria-label="Take the photo"></a></div>`,
    css: `.sub{margin:6px 0 16px!important}.view{padding:8px 14px 20px;border-radius:32px;background:var(--surface);border:3px solid var(--on-primary)}.view p{display:flex;justify-content:space-around;align-items:flex-end;height:118px;border-bottom:10px solid var(--border)}.view img{width:30%;height:96px;object-fit:contain;filter:drop-shadow(0 10px 8px rgb(11 11 12/.25))}.shut{display:block;width:80px;height:80px;margin:0 auto;border-radius:99px;background:var(--on-primary);border:6px solid var(--capsule);box-shadow:0 0 0 4px var(--on-primary)}`,
  };

  const seen = [["tuna", "Canned tuna", "tuna-canned-in-water-light", "2 cans"], ["lentils", "Lentils", "lentils-cooked", "1 bag"], ["banana", "Bananas", "banana", "4"], ["avocado", "Avocado", "avocado", "2"], ["bread", "Wheat bread", "whole-wheat-bread", "Half a loaf"], ["eggs", "Eggs", "egg-whole-large", "6"]];
  S["pantry-check"] = {
    html: `<div class="top">${back("pantry-snap")}<button class="link" data-set="${seen.map(([k]) => `s.pc.${k}=y`).join(";")}">Say yes to all</button></div><h1 class="t1">Is this right?</h1><p class="soft sub">We saw 6 foods. Check each one.</p>
<ul>${seen.map(([k, n, c, q]) => `<li>${cut(c, "")}<span><b>${n}</b><small>${q}</small></span><button aria-label="No, not ${n}" data-set="s.pc.${k}=n" data-on="s.pc.${k}=n">${icon("X", 22)}</button><button aria-label="Yes, ${n}" data-set="s.pc.${k}=y" data-on="s.pc.${k}=y">${icon("Check", 22)}</button></li>`).join("")}</ul>
<p class="lab">Only foods you say yes to are saved.</p>
<div class="foot"><a class="btn" href="#pantry" data-set="s.snapped=1">Save to my pantry</a></div>`,
    css: `.sub{margin:8px 0 8px!important}li{display:grid;grid-template-columns:60px minmax(0,1fr) 48px 48px;gap:8px;align-items:center;min-height:80px;border-bottom:1px solid var(--border)}li img{width:60px;height:60px;object-fit:contain}b{display:block;font:600 16px/1.25 var(--text)}small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}li button{width:48px;height:48px;border-radius:99px;background:var(--surface);display:grid;place-items:center}li [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}ul+p{margin:12px 0!important}`,
  };

  // Stores.
  S.stores = {
    html: `<div class="top">${back()}<a class="chip" href="#stores-near">${icon("MapPin", 16)}Find nearby</a></div><h1 class="t1">Stores</h1><p class="soft sub">The same ${cart.length} items at three stores.</p>
${stores.map(([n, t, mi], i) => `<button class="s" data-set="s.store=${n}" data-on="s.store=${n}"><span><b>${n}</b><small>${mi} miles</small></span><em>$${t}</em><small class="d">${i ? `$${(t - stores[0][1]).toFixed(2)} more than the lowest` : "Lowest total"}</small></button>`).join("")}
<table><thead><tr><th>Item</th><th>Bay</th><th>Corner</th><th>Harvest</th></tr></thead><tbody>${[["Salmon", "16.99", "17.97", "18.49"], ["Chicken", "11.49", "11.98", "12.98"], ["Eggs", "4.79", "4.49", "4.99"], ["Rice", "5.49", "5.99", "5.79"]].map((r) => `<tr><th>${r[0]}</th>${r.slice(1).map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table>
<p class="lab">Sample prices. Check the shelf before you buy.</p>
<div class="foot"><a class="btn" href="#store-handoff"><span>Send list to <span data-text="s.store">Corner Market</span></span></a>${nav("shop")}</div>`,
    css: `.sub{margin:8px 0 16px!important}.s{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;row-gap:10px;width:100%;padding:18px 16px;text-align:left;border:2px solid transparent;border-bottom-color:var(--border)}.s b{display:block;font:600 16px/1.3 var(--text)}.s small{font:500 14px/1.3 var(--text);color:var(--soft)}.s em{font:300 40px/1 var(--text);font-style:normal;letter-spacing:-.04em}.s .d{grid-column:1/3}.s[aria-pressed=true]{border-color:var(--primary);border-radius:20px}
table{width:100%;margin:24px 0 12px;border-collapse:collapse;font:500 14px/1 var(--text);font-variant-numeric:tabular-nums}th,td{padding:14px 0;border-bottom:1px solid var(--border);text-align:right}th:first-child{text-align:left}thead th{color:var(--soft);font-weight:600}tbody th{font-weight:600}`,
  };

  S["stores-near"] = {
    html: `<div class="top">${back("stores")}</div><h1 class="t2">Stores near you</h1>
<div class="zip"><input data-key="s.zip" inputmode="numeric" maxlength="5" aria-label="ZIP code"><button data-set="s.found=1" data-toast="Showing stores near that ZIP">Find</button></div><p class="lab">ZIP code</p>
<ul>${[["0.4", "Corner Market", "Open until 10 PM"], ["1.2", "Harvest Foods", "Open until 9 PM"], ["2.1", "Bay Grocery", "Open until 11 PM"], ["3.6", "Hillside Pantry", "Opens at 8 AM tomorrow"]].map(([mi, n, o]) => `<li><p><b>${mi}</b><small>miles</small></p><span><strong>${n}</strong><small>${o}</small></span><button class="chip" data-set="s.store=${n}" data-on="s.store=${n}"><span data-if="s.store!=${n}">Pick</span><span data-if="s.store=${n}">Picked</span></button></li>`).join("")}</ul>
<div class="foot"><a class="btn" href="#stores" data-back>Use my pick</a></div>`,
    css: `.zip{display:flex;align-items:center;gap:12px;margin-top:16px;border-bottom:3px solid var(--primary);padding-bottom:8px}.zip input{flex:1;min-width:0;height:80px;border:0;padding:0;background:none;outline:0;font:300 64px/1 var(--text);letter-spacing:.02em;color:inherit}.zip button{min-height:48px;padding:0 22px;border-radius:99px;background:var(--primary);color:var(--on-primary);font:600 16px/1 var(--text)}.zip+p{margin:6px 0 16px!important}
li{display:grid;grid-template-columns:64px minmax(0,1fr) auto;gap:12px;align-items:center;min-height:112px;border-top:1px solid var(--border)}li p b{display:block;font:300 36px/1 var(--text);letter-spacing:-.04em}li small{display:block;font:500 12px/1.4 var(--text);color:var(--soft)}strong{display:block;font:600 16px/1.3 var(--text)}`,
  };

  S["store-handoff"] = {
    tone: "grey",
    html: `<div class="top">${back("stores", "X", "Close")}</div><h1 class="t1">No order is placed</h1><p class="say">We send your list to <b data-text="s.store">Corner Market</b>. You check it, order and pay there. We charge nothing.</p>
<div class="way">${["Pickup", "Delivery"].map((w) => `<button data-set="s.way=${w}" data-on="s.way=${w}">${w}</button>`).join("")}</div>
<h2 class="t3">7 matched, 1 to find</h2><ul>${cart.map(([id, name, qty, , art]) => `<li>${cut(art, "")}<b>${name}</b><span>${id === "broccoli" ? "Find it yourself" : qty}</span></li>`).join("")}</ul>
<div class="ok" data-if="s.sent">${icon("CircleCheck", 24)}<p><b>Your list is ready there</b>Nothing was ordered or charged.</p></div>
<div class="foot"><button class="btn" data-set="s.sent=1" data-if="!s.sent">Send my list</button><a class="btn" href="#shop" data-if="s.sent">Go back to the list</a><a class="btn white" href="#shop-share">Copy it as text instead</a></div>`,
    css: `.say{margin:14px 0 24px!important;font:500 20px/1.4 var(--text)}.way{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:99px;background:var(--background)}.way button{min-height:52px;text-align:center;border-radius:99px;font:600 16px/1 var(--text)}.way [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}
h2{margin:24px 0 8px!important}ul{padding:4px 16px!important;border-radius:32px;background:var(--background)}li{display:grid;grid-template-columns:44px minmax(0,1fr) auto;gap:12px;align-items:center;min-height:56px;font:600 16px/1.25 var(--text)}li+li{border-top:1px solid var(--border)}li img{width:44px;height:44px;object-fit:contain}li b{font-weight:600}li span{font:500 14px/1.3 var(--text);color:var(--soft)}.ok{display:flex;gap:14px;align-items:center;margin-top:8px;padding:20px;border-radius:20px;background:var(--background)}.ok b{display:block;font-weight:600}.foot button.btn{width:calc(100% - 16px)}`,
  };

  S["lunch-near"] = {
    html: `<div class="top">${back()}<div class="ar">${[["home", "Home"], ["trip", "Traveling"]].map(([k, l]) => `<button data-set="s.area=${k}" data-on="s.area=${k}">${l}</button>`).join("")}</div></div><h1 class="t1">Lunch nearby</h1>
${[["home", [["4", "Green Bowl Counter", "Chicken rice bowl", "About 620 kcal", "rice-bowl"], ["7", "Harbor Soup Room", "Beef stew", "About 510 kcal", "soup-stew"], ["11", "Corner Deli", "Avocado and leaf salad", "About 460 kcal", "salad"]]], ["trip", [["3", "Station Kitchen", "Tuna poke bowl", "About 540 kcal", "sushi-poke"], ["9", "Park Street Grill", "White fish and spinach", "About 400 kcal", "white-fish"]]]].map(([a, l]) => `<ol data-if="s.area=${a}">${l.map(([m, p, d, k, ph]) => `<li>${photo(ph, d)}<div><span class="lab">${p}, ${m} min walk</span><strong>${d}</strong><span>${k}</span><a class="link" href="#log">Log this lunch</a></div></li>`).join("")}</ol>`).join("")}
<p class="lab">Photos show the kind of dish. Calories are estimates. Ask the place about allergies.</p><div class="foot"></div>`,
    css: `.ar{display:flex;gap:4px;padding:4px;border-radius:99px;background:var(--surface)}.ar button{min-height:44px;padding:0 16px;border-radius:99px;font:600 14px/1 var(--text)}.ar [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}
ol{margin:16px 0!important}li{display:grid;grid-template-columns:112px minmax(0,1fr);gap:14px;align-items:center;margin-bottom:16px}li img{width:112px;height:128px;object-fit:cover;border-radius:20px}li:first-child{grid-template-columns:minmax(0,1fr);gap:10px}li:first-child img{width:100%;height:220px;border-radius:32px}li strong{display:block;font:600 20px/1.2 var(--text)}li div>span:not(.lab){display:block;font:500 14px/1.5 var(--text)}`,
  };

  S.recall = {
    html: `<div class="top">${back("pantry")}<span class="tag">Recall notice</span></div><h1 class="t1">Do not eat this spinach</h1><p class="soft sub">The maker recalled it. It may carry germs that can make you sick.</p>
<div class="it">${cut("spinach-cooked", "Chopped spinach")}<p><b>Frozen chopped spinach</b><span>10 oz bag</span></p></div>
<p class="lab">Check the back of the bag for this code</p><p class="code">S2214</p>
<ul><li><b>Do not cook it.</b><span>Keep it out of your meals.</span></li><li><b>Throw it out.</b><span>Or take it back to the store.</span></li><li><b>Wash the shelf.</b><span>Clean where the bag sat.</span></li></ul>
<p class="lab">A sample notice, not a real recall.</p>
<div class="foot"><a class="btn" href="#pantry" data-set="s.recall=out" data-toast="Removed from your pantry">Remove it from my pantry</a><a class="btn soft" href="#pantry" data-set="s.recall=none" data-toast="Notice closed">Keep mine, codes differ</a></div>`,
    css: `.tag{padding:10px 14px;border-radius:99px;border:2px solid var(--danger);color:var(--danger);font:700 14px/1 var(--text)}.sub{margin:12px 0 20px!important}.it{display:flex;align-items:center;gap:16px;padding:12px 16px;border-radius:20px;background:var(--surface)}.it img{width:88px;height:88px;object-fit:contain}.it b{display:block;font:600 16px/1.3 var(--text)}.it span{font:500 14px/1.3 var(--text);color:var(--soft)}.it+p{margin-top:20px!important}.code{font:300 80px/1.1 var(--text);letter-spacing:-.02em;color:var(--danger)}ul{margin:16px 0!important;padding:20px 24px!important;border-radius:32px;border:2px solid var(--danger)}li+li{margin-top:16px}li b{display:block;font:600 28px/1.15 var(--text);letter-spacing:-.03em}li span{font:500 16px/1.4 var(--text);color:var(--soft)}`,
  };

  S["shop-empty"] = {
    html: `<div class="top">${back("shop-lists")}</div><div class="empty">${pet("hero/sprout-thinking", "")}</div><h1 class="t1">Nothing on your list</h1><p class="soft sub">Build a list from your meals, or add one thing.</p>
<div class="foot"><a class="btn" href="#shop-build-budget">Build a list</a><a class="btn soft" href="#shop-add">Add one item</a>${nav("shop")}</div>`,
    css: `.empty{display:grid;place-items:end center;height:min(38vh,320px);margin-bottom:28px;border-bottom:12px solid var(--border)}.empty img{width:190px;height:190px;object-fit:contain}h1,.sub{text-align:center}.sub{margin-top:10px!important}`,
  };
  return S;
};
