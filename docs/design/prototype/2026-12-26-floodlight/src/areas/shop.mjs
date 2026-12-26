// Shop: the list, the walk, the receipt, sharing and money. One combined list (README, "More state helpers").
// Prices are samples. Store names are made up.
export const aisles = [["F", "Fish and meat", "Fish", "and meat"], ["D", "Dairy and eggs", "Dairy", "and eggs"], ["P", "Produce", "Produce", "fruit and veg"], ["N", "Pantry", "Pantry", "shelf food"]];
export const groceries = (cart, extras) => [...cart, ...extras].map(([key, name, qty, price, art, aisle]) => ({ key, name, qty, price, art, aisle: aisles.find((a) => a[1] === aisle)[0] }))
  .sort((a, b) => "FDPN".indexOf(a.aisle) - "FDPN".indexOf(b.aisle));
export const state = { "s.o0": "F", "s.o1": "D", "s.o2": "P", "s.o3": "N", "s.walk": "1", "s.listname": "This week", "s.saved": "week" };

export default ({ icon, cut, pet, ib, nav, fill, cart, extras, stores, week }) => {
  const S = {}, all = groceries(cart, extras), keys = all.map((g) => g.key);
  const back = (to = "shop", i = "ArrowLeft", l = "Back") => ib(to, i, l, "data-back");
  const art = (g, cls = "") => (g.art ? cut(g.art, "", cls) : "");
  const none = keys.map((k) => `!need.${k}`).join(" & ");
  // The next thing to get: the first one still needed, in the usual walking order.
  const next = (g, i) => [`need.${g.key}`, ...all.slice(0, i).map((x) => `!need.${x.key}`)].join(" & ");

  S.shop = {
    lead: "How many are in the cart, filling orange, with the next food beside it",
    html: `<div class="top"><h1 class="mark">Shop</h1><div class="tr"><a class="chip" href="#shop-add">${icon("Plus", 18)}Add</a>${ib("shop-share", "Share", "Share your list")}</div></div>
<div class="hero">${fill("3", "shopPct", "n0", `data-text="shopGot"`)}${all.map((g, i) => (g.art ? cut(g.art, "", "cutout nx").replace("<img", `<img data-if="${next(g, i)}"`) : "")).join("")}</div>
<p class="of">of <b data-text="shopTotal">8</b> in the cart, $<span data-text="shopTrip">58.08</span> in all at <span data-text="shopName">Corner Market</span></p>
${all.map((g, i) => `<div class="next" data-if="${next(g, i)}"><p class="ln"><span class="tag">Next</span>${aisles.find((a) => a[0] === g.aisle)[1]}</p><h2 class="t1">${g.name}</h2><p class="q"><b>${g.qty}</b><span>$<span data-text="price.${g.key}">${g.price}</span></span></p></div>`).join("")}
<div class="next" data-if="${none} & shopTotal & !shopLeft"><h2 class="t1">All in the cart</h2><p class="q"><span>Nothing left to find.</span></p></div>
<div class="next" data-if="${none} & shopTotal & shopLeft"><h2 class="t1">Your extras are left</h2><p class="q"><span>Tick them off below.</span></p></div>
<div class="next" data-if="!shopTotal"><h2 class="t1">Nothing on your list</h2><p class="q"><span>Build one from your meals, or add one thing.</span></p></div>
<ul class="list">${all.map((g) => `<li data-if="on.${g.key}"><button class="ck" data-toggle="got.${g.key}" data-on="got.${g.key}" aria-label="${g.name} in the cart">${icon("Check", 20)}</button>${g.key === "salmon" ? `<a class="nm" href="#shop-item"><b>${g.name}</b><small>${g.qty}, see details</small></a>` : `<span class="nm"><b>${g.name}</b><small>${g.qty}</small></span>`}<span class="pic">${art(g)}</span><em>$<span data-text="price.${g.key}">${g.price}</span></em></li>`).join("")}</ul>
<ul class="list own" data-each="own"><template><li><button class="ck" data-toggle="got.own.{0}" data-on="got.own.{0}" aria-label="{0} in the cart">${icon("Check", 20)}</button><span class="nm"><b>{0}</b><small>You added it, no price</small></span><button class="x" data-drop="own|{i}" data-set="got.own.{0}=" aria-label="Take {0} off the list">${icon("X", 20)}</button></li></template></ul>
<p class="lab smp">Sample prices. A store may charge more or less.</p>
<nav class="more" aria-label="Shop tools">
<a href="#shop-build-budget"><b>Build a list</b><span>From your meals</span></a>
<a href="#shop-plan"><b>Plan the week</b><span>Seven dinners</span></a>
<a href="#shop-batch"><b>Batch prep</b><span>Four boxes</span></a>
<a href="#pantry"><b>Pantry</b><span>What you have</span></a>
<a href="#stores"><b>Stores</b><span>Bay $<i data-text="trip.bay"></i></span></a>
<a href="#shop-budget"><b>Budget</b><span data-if="!s.nobudget & !budgetOver">$<i data-text="budgetLeft"></i> to spare</span><span data-if="!s.nobudget & budgetOver">$<i data-text="budgetOver"></i> over</span><span data-if="s.nobudget">Not set</span></a>
<a href="#shop-prices"><b>Prices</b><span>By weight</span></a>
<a href="#shop-lists"><b>Saved lists</b><span>Use one again</span></a>
<a href="#shop-sections"><b>Aisle order</b><span>Your route</span></a>
<a href="#lunch-near"><b>Lunch nearby</b><span>Ideas to buy</span></a></nav>
<div class="foot"><div class="act">${all.map((g, i) => `<button class="btn" data-if="${next(g, i)}" data-toggle="got.${g.key}">Got the ${g.name.toLowerCase()}</button>`).join("")}<a class="btn" data-if="${none} & shopTotal & !shopLeft" href="#shop-done">See what you spent</a><a class="btn alt" data-if="${none} & shopTotal & shopLeft" href="#shop-done">Finish shopping</a><a class="btn" data-if="!shopTotal" href="#shop-build-budget">Build a list</a><a class="btn alt walk" href="#shop-walk" data-set="s.walk=1" aria-label="Walk the store aisle by aisle">${icon("Footprints", 24)}</a></div>${nav("shop")}</div>`,
    css: `.tr{display:flex;gap:8px}.hero{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;height:42cqw;flex:none}.hero .n0{font-size:54cqw}.hero .nx{width:56cqw;height:42cqw;margin-right:-4px}
.of{font:500 16px/1.35 var(--text);margin-top:12px!important;color:var(--text-muted)}.of b{color:var(--fg)}.next{margin-top:24px}.ln{display:flex;align-items:center;gap:10px;font:600 14px/1 var(--text)}.next h2{margin:12px 0 8px}.q{display:flex;justify-content:space-between;gap:12px;font:500 16px/1.3 var(--text);color:var(--text-muted)}.q b{color:var(--fg);font-weight:600}
.list{margin-top:24px!important}.list.own{margin-top:0!important}.list li{display:grid;grid-template-columns:44px minmax(0,1fr) 48px 58px;gap:10px;align-items:center;min-height:68px;border-top:1px solid var(--border)}.ck{width:44px;height:44px;border-radius:99px;box-shadow:inset 0 0 0 2px var(--text-muted);display:grid;place-items:center;color:transparent}.ck[aria-pressed=true]{background:var(--fg);box-shadow:none;color:var(--on-light)}.nm{display:flex;flex-direction:column;justify-content:center;min-height:56px}.nm b{font:600 16px/1.25 var(--text)}.nm small{font:400 14px/1.3 var(--text);color:var(--text-muted)}.ck[aria-pressed=true]+.nm b{text-decoration:line-through;color:var(--text-muted)}.pic img{width:48px;height:48px;object-fit:contain}.list em{text-align:right;font:700 20px/1 var(--display);font-stretch:70%}.own li{grid-template-columns:44px minmax(0,1fr) 44px}.x{width:44px;height:44px;display:grid;place-items:center}
.smp{margin:12px 0 28px!important}.more{display:grid;grid-template-columns:1fr 1fr;column-gap:12px;margin-bottom:8px}.more a{display:flex;flex-direction:column;justify-content:center;min-height:84px;border-top:1px solid var(--border)}.more b{font:800 28px/.95 var(--display);font-stretch:58%;text-transform:uppercase}.more span{font:400 14px/1.3 var(--text);color:var(--text-muted);margin-top:6px}
.act{display:flex;gap:8px}.act .btn{flex:1}.act .walk{flex:none;width:64px;padding:0}`,
  };

  const quick = ["banana", "avocado", "bread", "almonds"].map((k) => all.find((g) => g.key === k));
  S["shop-add"] = {
    over: "shop", lead: "One typing line in huge capitals",
    html: `<h1 class="lab">Add to your list</h1><input class="ty" data-key="s.newitem" maxlength="32" placeholder="Type it" aria-label="Item name" autocomplete="off">
<p class="lab">Or tap one</p><div class="qp">${quick.map((g) => `<button data-set="off.${g.key}=" data-toggle="add.${g.key}" data-on="on.${g.key}">${art(g)}<span>${g.name}</span></button>`).join("")}</div>
<button class="btn" data-if="s.newitem" data-set="own^=$s.newitem;s.newitem=" data-toast="Added to your list" data-close>Add it</button><a class="btn alt" data-if="!s.newitem" href="#shop-pick">Pick from a longer list</a>`,
    css: `.ty{width:100%;border:0;background:none;color:var(--fg);caret-color:var(--primary);outline:0;padding:12px 0 8px;margin-bottom:20px;border-bottom:2px solid var(--border);border-radius:0;font:800 56px/1 var(--display);font-stretch:60%;text-transform:uppercase}.ty::placeholder{color:var(--text-muted);opacity:1}.ty:focus{border-color:var(--primary)}.qp{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px;margin:8px 0 20px}.qp button{display:flex;flex-direction:column;align-items:center;gap:6px;padding:10px 0;border-radius:var(--r-md);font:500 14px/1.2 var(--text);text-align:center}.qp img{width:64px;height:64px;object-fit:contain}.qp [aria-pressed=true]{background:var(--fg);color:var(--on-light)}`,
  };

  S["shop-pick"] = {
    lead: "A search line over every food, with a count of what is on the list",
    html: `<div class="top">${back()}<p class="ct"><b data-text="shopTotal">8</b> on your list</p></div><h1 class="t2">Pick from your foods</h1>
<input class="in" type="search" data-filter="pick" placeholder="Search foods" aria-label="Search foods">
<ul data-list="pick">${[...all].sort((a, b) => a.name.localeCompare(b.name)).map((g) => `<li data-if="allowed.${g.key}" data-k="${g.name}"><button role="switch" aria-label="${g.name}" ${cart.some((c) => c[0] === g.key) ? `data-toggle="off.${g.key}"` : `data-set="off.${g.key}=" data-toggle="add.${g.key}"`} data-on="on.${g.key}"><span>${g.name}<small>${g.qty}</small></span><i>${icon("Plus", 20)}${icon("Check", 20)}</i></button></li>`).join("")}</ul>
<p class="lab" data-none="pick" hidden>No food by that name. Add it by hand from the list screen.</p>
<p class="lab" data-if="rules">Foods your rules leave out are not shown.</p>
<div class="foot"><a class="btn" href="#shop" data-back>Done</a></div>`,
    css: `.ct{font:500 14px/1 var(--text);color:var(--text-muted)}.ct b{font:800 28px/1 var(--display);font-stretch:65%;color:var(--fg);margin-right:4px}h1{margin-bottom:14px!important}.in{margin-bottom:8px!important}li button{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:64px;border-bottom:1px solid var(--border);text-align:left}li span{font:600 16px/1.25 var(--text)}li small{display:block;font:400 14px/1.3 var(--text);color:var(--text-muted)}li i{width:44px;height:44px;flex:none;border-radius:99px;background:var(--raised);display:grid;place-items:center}li i svg+svg,[aria-checked=true] i svg{display:none}[aria-checked=true] i{background:var(--fg);color:var(--on-light)}[aria-checked=true] i svg+svg{display:block}`,
  };

  const uses = [["Today", ""], ["Sunday", "Sun"], ["Monday", "Mon"], ["Tuesday", "Tue"], ["Wednesday", "Wed"], ["Thursday", "Thu"], ["Friday", "Fri"]].flatMap(([day, d]) => [["breakfast", "breakfast"], ["snack1", "morning snack"], ["lunch", "lunch"], ["snack2", "afternoon snack"], ["dinner", "dinner"]].map(([s, l]) => [day, l, !d ? s : s === "dinner" ? `w.${d}` : `w.${d}.${s}`]));
  S["shop-item"] = {
    lead: "One salmon fillet, huge and lit, above its price",
    html: `<div class="top">${back()}${ib("shop-share", "Share", "Share your list")}</div>${cut("salmon-wild-sockeye-cooked", "Cooked salmon fillet", "cutout big")}
<h1 class="t1">Salmon fillet</h1><div class="pr"><b class="n2">$<span data-text="price.salmon">17.97</span></b><p>for 1½ lb<small>Sample price</small></p></div>
<p class="st" data-if="!allowed.salmon">Your food rules keep fish off the list.</p>
<p class="st" data-if="allowed.salmon & on.salmon">It is on your list.</p><p class="st" data-if="allowed.salmon & !on.salmon">It is off your list.</p>
<h2 class="lab">Meals this week that use it</h2><ul>${uses.map(([day, l, k]) => `<li data-if="${k}~salmon"><a href="#shop-plan"><b>${day} ${l}</b><span data-text="${k}.name"></span></a></li>`).join("")}</ul>
<p class="nothing" data-if="${uses.map(([, , k]) => `!${k}~salmon`).join(" & ")}">No meal in your week uses salmon.</p>
<a class="link" href="#shop-prices">Compare protein prices</a>
<div class="foot"><button class="btn" data-if="allowed.salmon & on.salmon & !got.salmon" data-toggle="got.salmon">Put it in the cart</button><button class="btn done" data-if="on.salmon & got.salmon" data-toggle="got.salmon">${icon("Check", 20)}In the cart, undo</button>
<button class="btn alt" data-if="on.salmon & !got.salmon" data-set="off.salmon=1" data-toast="Taken off your list">I have enough at home</button><button class="btn" data-if="allowed.salmon & !on.salmon" data-set="off.salmon=">Put it back on the list</button></div>`,
    css: `.big{width:100%;height:220px;margin:-4px 0 8px}.pr{display:flex;align-items:flex-end;gap:14px;margin:14px 0 16px}.pr p{font:600 16px/1.3 var(--text)}.pr small{display:block;font:400 14px/1.3 var(--text);color:var(--text-muted)}.st{font:500 16px/1.4 var(--text);margin-bottom:20px!important}li a{display:flex;flex-direction:column;justify-content:center;min-height:60px;border-top:1px solid var(--border)}li b{font:600 16px/1.3 var(--text)}li span{font:400 14px/1.3 var(--text);color:var(--text-muted)}.nothing{margin-top:6px!important;font:500 16px/1.4 var(--text)}.link{margin-top:8px;align-self:flex-start}.foot .done{background:var(--raised);color:var(--fg)!important}`,
  };

  // The walk: one aisle per page, in the order set on Aisle order.
  S["shop-walk"] = {
    lead: "The aisle's name as tall as a hand, its foods in big rows",
    html: `<div class="top">${back("shop", "X", "Leave the store view")}<h1 class="lab"><span data-text="shopGot">3</span> of <span data-text="shopTotal">8</span> in the cart</h1></div>
<div class="seg" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i data-on="s.walk=${i}"></i>`).join("")}</div>
${[0, 1, 2, 3].map((i) => aisles.map(([a, , big, rest]) => {
      const mine = all.filter((g) => g.aisle === a);
      return `<section data-if="s.walk=${i + 1} & s.o${i}=${a}"><h2><b>${big}</b><small>${aisles.find((x) => x[0] === a)[1]}, stop ${i + 1} of 4</small></h2><ul>${mine.map((g) => `<li data-if="on.${g.key}"><button data-toggle="got.${g.key}" data-on="got.${g.key}"><span class="w"><b>${g.name}</b><small>${g.qty}</small></span>${art(g)}<i>${icon("Check", 28)}</i></button></li>`).join("")}</ul><p class="nil" data-if="${mine.map((g) => `!on.${g.key}`).join(" & ")}">Nothing to get here.</p></section>`;
    }).join("")).join("")}
<div class="xt" data-if="s.walk=4 & own.n"><p class="lab">Things you added</p><ul data-each="own"><template><li><button data-toggle="got.own.{0}" data-on="got.own.{0}"><span class="w"><b>{0}</b></span><i>${icon("Check", 28)}</i></button></li></template></ul></div>
<div class="foot"><div class="act">${[2, 3, 4].map((i) => `<button class="btn alt back" data-if="s.walk=${i}" data-set="s.walk=${i - 1}" aria-label="Go back one stop">${icon("ArrowLeft", 24)}</button>`).join("")}${[1, 2, 3].map((i) => `<button class="btn" data-if="s.walk=${i}" data-set="s.walk=${i + 1}">Go to stop ${i + 1}</button>`).join("")}<a class="btn" data-if="s.walk=4" href="#shop-done">Finish shopping</a></div></div>`,
    css: `.seg{display:flex;gap:4px;height:8px;flex:none}.seg i{flex:1;border-radius:4px;background:var(--border)}.seg i[data-lit]{background:var(--primary)}h2{margin:20px 0 14px!important}h2 b{display:block;font:800 36cqw/.8 var(--display);font-stretch:50%;text-transform:uppercase;padding-top:.02em}h2 small{display:block;font:500 16px/1.3 var(--text);color:var(--text-muted);margin-top:14px}
section{flex:1 0 auto;display:flex;flex-direction:column}section ul{flex:1;display:flex;flex-direction:column}section li{flex:1;display:flex;max-height:184px}li button{display:flex;align-items:center;gap:12px;width:100%;min-height:104px;border-top:1px solid var(--border);text-align:left}.w{flex:1;min-width:0}.w b{display:block;font:800 36px/.95 var(--display);font-stretch:62%;text-transform:uppercase}.w small{display:block;font:500 16px/1.3 var(--text);color:var(--text-muted);margin-top:4px}li img{width:96px;height:96px;object-fit:contain;flex:none}li i{width:56px;height:56px;flex:none;border-radius:99px;box-shadow:inset 0 0 0 2px var(--text-muted);display:grid;place-items:center;color:transparent}[aria-pressed=true] i{background:var(--fg);box-shadow:none;color:var(--on-light)}[aria-pressed=true] .w b{text-decoration:line-through;color:var(--text-muted)}[aria-pressed=true] img{opacity:.4}.nil{font:500 20px/1.4 var(--text);padding-top:16px!important;border-top:1px solid var(--border)}.xt .lab{margin:20px 0 6px!important}.act{display:flex;gap:8px}.act .btn{flex:1}.act .back{flex:none;width:64px;padding:0}`,
  };

  // Only what is in the cart goes in; earlier stock stays.
  const stock = keys.map((k) => `new.${k}=$got.${k}`).join(";");
  S["shop-done"] = {
    tone: "lit", lead: "White ground with the money spent as one huge figure",
    html: `<div class="top">${ib("shop", "X", "Close")}${ib("shop-budget", "Wallet", "See your budget")}</div><h1 class="t2"><span data-if="shopGot">Shopping done</span><span data-if="!shopGot">Cart is empty</span></h1>
<p class="big"><small>$</small><b data-text="shopSpent">12.97</b></p><p class="of"><span data-text="shopGot">3</span> of <span data-text="shopTotal">8</span> things at <span data-text="shopName">Corner Market</span>, Saturday</p>
<ul>${all.map((g) => `<li data-if="on.${g.key} & got.${g.key}"><span>${g.name}</span><em>$<span data-text="price.${g.key}">${g.price}</span></em></li>`).join("")}</ul>
<ul data-each="own"><template><li data-if="got.own.{0}"><span>{0}</span><em>No price</em></li></template></ul>
<div class="left" data-if="shopLeft"><h2 class="lab"><span data-text="shopLeft">5</span> still to get</h2><p>${all.map((g) => `<span data-if="need.${g.key}">${g.name}</span>`).join("")}</p></div>
<p class="lab">Sample prices. This is not a store receipt.</p>
<div class="foot"><a class="btn" data-if="shopGot" href="#pantry" data-set="s.stocked=1;${stock}" data-toast="Added to your pantry">Put it in my pantry</a><a class="btn alt" href="#shop">Go back to the list</a></div>`,
    css: `.big{display:flex;align-items:flex-start;margin:20px 0 14px!important}.big b{font:800 36cqw/.8 var(--display);font-stretch:50%}.big small{font:800 12cqw/1 var(--display);font-stretch:60%;margin-right:4px}.of{font:600 16px/1.35 var(--text);margin-bottom:20px!important}li{display:flex;justify-content:space-between;gap:12px;align-items:center;min-height:48px;border-top:1px solid var(--border);font:500 16px/1.25 var(--text)}li em{font:700 20px/1 var(--display);font-stretch:70%}.left{margin:20px 0 4px}.left p{display:flex;flex-wrap:wrap;gap:2px 14px;margin-top:4px!important;font:800 24px/1.15 var(--display);font-stretch:62%;text-transform:uppercase}.lab{margin-top:12px!important;color:var(--soft)}.foot .alt{background:var(--card)}`,
  };

  S["shop-sections"] = {
    lead: "Four aisle names as big as signs, numbered in walking order",
    html: `<div class="top">${back()}</div><h1 class="t2">Aisle order</h1><p class="lab sub">Put them in the order you walk the store.</p>
<ol>${[0, 1, 2, 3].map((i) => `<li><em>${i + 1}</em>${aisles.map(([a, name, big, rest]) => `<div data-if="s.o${i}=${a}"><p><b>${big}</b><small>${rest}</small></p>${i ? `<button class="ib" aria-label="Move ${name} up" data-set="s.o${i}=$s.o${i - 1};s.o${i - 1}=${a}">${icon("ArrowUp", 24)}</button>` : ""}</div>`).join("")}</li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#shop-walk" data-set="s.walk=1">Walk the store</a></div>`,
    css: `.sub{margin:8px 0 12px!important}ol{flex:1 0 auto!important;display:flex;flex-direction:column}li{flex:1;display:grid;grid-template-columns:44px minmax(0,1fr);align-items:center;min-height:112px;border-top:1px solid var(--border)}em{font:800 56px/1 var(--display);font-stretch:52%;color:var(--text-muted)}li>div{display:flex;align-items:center;justify-content:space-between;gap:8px}li b{display:block;font:800 22cqw/.85 var(--display);font-stretch:50%;text-transform:uppercase}li small{display:block;font:400 14px/1.3 var(--text);color:var(--text-muted)}`,
  };

  const brunch = ["eggs", "yogurt", "berries", "bread", "avocado", "banana"].map((k) => all.find((g) => g.key === k));
  const clear = `${keys.map((k) => `off.${k}=1;add.${k}=;got.${k}=`).join(";")};own=`;
  S["shop-lists"] = {
    lead: "Two list names in tall capitals, the chosen one opened as a wall of food",
    html: `<div class="top">${back()}</div><h1 class="lab">Saved lists</h1>
<div class="names"><button data-set="s.saved=week" data-on="s.saved=week"><span data-text="s.listname">This week</span></button><button data-set="s.saved=brunch" data-on="s.saved=brunch">Holiday brunch</button></div>
<div data-if="s.saved=week"><p class="lab"><span data-text="shopTotal">8</span> things, <span data-text="shopGot">3</span> in the cart</p><div class="wall">${all.map((g) => `<figure data-if="on.${g.key}">${art(g)}<figcaption>${g.name}</figcaption></figure>`).join("")}</div></div>
<div data-if="s.saved=brunch"><p class="lab">6 things, saved Tuesday</p><div class="wall">${brunch.map((g) => `<figure>${art(g)}<figcaption>${g.name}<small data-if="on.${g.key}">On your list</small><small data-if="!allowed.${g.key}">Your rules leave it out</small></figcaption></figure>`).join("")}</div></div>
<div class="foot"><a class="btn" data-if="s.saved=week" href="#shop">Open this list</a><a class="btn quiet" data-if="s.saved=week & shopTotal" href="#shop-empty" data-set="${clear}">Clear this list</a><a class="btn" data-if="s.saved=brunch" href="#shop" data-set="${brunch.map((g) => `off.${g.key}=;add.${g.key}=1`).join(";")}" data-toast="Brunch added to your list">Add these to my list</a></div>`,
    css: `.names{display:grid;margin:10px 0 20px}.names button{min-height:64px;text-align:left;font:800 15cqw/.9 var(--display);font-stretch:52%;text-transform:uppercase;color:var(--text-muted);padding:6px 0;border-bottom:1px solid var(--border)}.names [aria-pressed=true]{color:var(--fg)}.wall{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 8px;margin-top:14px}figure{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;text-align:center;font:500 14px/1.25 var(--text)}figure img{width:100%;height:84px;object-fit:contain;margin-bottom:6px}small{display:block;color:var(--text-muted);font-size:12px}`,
  };

  S["shop-share"] = {
    over: "shop", lead: "The exact words that get copied, on a white slip",
    html: `<h1 class="t2">Share your list</h1><p class="lab sub">This is what gets copied.</p>
<div class="slip" role="group" tabindex="0" aria-label="The text that gets copied"><p class="h" data-text="s.listname">This week</p>${all.map((g) => `<p data-if="on.${g.key}">${g.name}, ${g.qty}<span data-if="got.${g.key}"> (got it)</span></p>`).join("")}<div data-each="own"><template><p>{0}</p></template></div><p class="h" data-if="s.rules & rules">Food rules: <span data-text="rules"></span></p><p class="h" data-if="s.rules & !rules">Food rules: none set</p></div>
<div class="rl"><span>Add my food rules<small>This can show an allergy or diet.</small></span><button class="sw" role="switch" data-toggle="s.rules" data-on="s.rules" aria-label="Add my food rules"></button></div>
<button class="btn" data-toast="List copied" data-close>${icon("Copy", 20)}Copy the list</button>`,
    css: `.sub{margin:6px 0 14px!important}.slip{max-height:300px;overflow:auto;padding:20px;border-radius:var(--r-sm);background:var(--text-primary);color:var(--on-light);font:500 16px/1.7 var(--text)}.h{font:800 24px/1.2 var(--display);font-stretch:65%;text-transform:uppercase}.h~.h{margin-top:12px!important;font:600 16px/1.4 var(--text);text-transform:none}.rl{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:14px 0;font:600 16px/1.3 var(--text)}.rl small{display:block;font:400 14px/1.3 var(--text);color:var(--text-muted)}`,
  };

  const cents = aisles.map(([a]) => all.filter((g) => g.aisle === a).map((g) => Object.entries(stores).map(([s, [, rate]]) => `<i data-row="shb_${a}|${Math.round(g.price * rate * 100)}|0|0|0" data-if="on.${g.key} & store=${s}"></i>`).join("")).join("")).join("");
  S["shop-budget"] = {
    lead: "Money to spare in giant figures over one thick bar",
    html: `<div class="top">${back()}<a class="chip" href="#shop-prices">Compare prices</a></div><h1 class="lab"><span data-if="!s.nobudget & !budgetOver">Left to spare</span><span data-if="!s.nobudget & budgetOver">Over your budget</span><span data-if="s.nobudget">Your list costs</span></h1>
<p class="big" data-if="!s.nobudget & !budgetOver"><small>$</small><b data-text="budgetLeft">16.92</b></p><p class="big over" data-if="!s.nobudget & budgetOver"><small>$</small><b data-text="budgetOver"></b></p><p class="big" data-if="s.nobudget"><small>$</small><b data-text="shopTrip"></b></p>
<div class="bar2" data-if="!s.nobudget" data-bar="budgetPct" data-on="budgetOver"><i></i></div><p class="cap" data-if="!s.nobudget">$<span data-text="shopTrip">58.08</span> list, $<span data-text="budget">75</span> budget</p>
<ul>${aisles.map(([a, name]) => `<li><span>${name}</span><b>$<i data-calc="sum.shb_${a}.kcal / 100" data-dp="2"></i></b></li>`).join("")}</ul><div hidden>${cents}</div>
<div class="adj"><button class="ib" aria-label="5 dollars less" data-step="budget" data-by="-5" data-min="25" data-set="s.nobudget=">${icon("Minus", 22)}</button><p><b>$<span data-text="budget">75</span></b>Weekly budget</p><button class="ib" aria-label="5 dollars more" data-step="budget" data-by="5" data-max="200" data-set="s.nobudget=">${icon("Plus", 22)}</button></div>
<div class="foot"><a class="btn" href="#shop" data-back>Keep this budget</a></div>`,
    css: `.big{display:flex;align-items:flex-start;margin:12px 0 18px!important}.big b{font:800 40cqw/.8 var(--display);font-stretch:50%}.big small{font:800 14cqw/1 var(--display);font-stretch:60%;color:var(--text-muted);margin-right:4px}.over b{color:var(--danger)}.bar2{height:40px;border-radius:var(--r-sm);background:var(--raised);overflow:hidden;flex:none}.bar2 i{display:block;height:100%;width:var(--v);background:var(--fg);transition:width .4s}.bar2[data-lit] i{background:var(--danger)}.cap{font:600 16px/1.3 var(--text);margin-top:10px!important}ul{margin-top:20px!important}li{display:flex;justify-content:space-between;align-items:center;min-height:52px;border-top:1px solid var(--border);font:500 16px/1 var(--text)}li b{font:800 28px/1 var(--display);font-stretch:65%}li i{font-style:normal}.adj{display:flex;align-items:center;justify-content:space-between;margin-top:8px;padding-top:16px;border-top:1px solid var(--border)}.adj p{text-align:center;font:400 14px/1.3 var(--text);color:var(--text-muted)}.adj b{display:block;font:800 40px/1 var(--display);font-stretch:65%;color:var(--fg)}`,
  };

  // [name, $ per 100 g at Corner Market]; protein is $ per 30 g.
  const perG = [["White rice", 0.44], ["Broccoli", 0.56], ["Greek yogurt", 0.64], ["Eggs", 0.75], ["Spinach", 1.23], ["Chicken breast", 1.32], ["Blueberries", 1.6], ["Salmon fillet", 2.64]];
  const perP = [["Chicken breast", 1.72], ["Eggs", 1.79], ["Greek yogurt", 1.92], ["Salmon fillet", 3.6]];
  S["shop-prices"] = {
    lead: "Price bars, thick and straight, cheapest on top",
    html: `<div class="top">${back()}</div><h1 class="t2">Prices</h1>
<div class="md"><button class="chip" data-set="s.unit=" data-on="s.unit!=p">Per 100 g</button><button class="chip" data-set="s.unit=p" data-on="s.unit=p">Per 30 g protein</button></div>
${Object.entries(stores).map(([s, [name, rate]]) => [["p", perP], ["g", perG]].map(([u, l]) => `<ol data-if="store=${s} & s.unit${u === "p" ? "=p" : "!=p"}">${l.map(([n, v]) => `<li style="--v:${(v / l.at(-1)[1] * 100).toFixed(0)}%"><i></i><b>$${(v * rate).toFixed(2)}</b><span>${n}</span></li>`).join("")}</ol>`).join("")).join("")}
<p class="lab">Sample prices at <span data-text="shopName">Corner Market</span>. Weights of fresh food are estimates.</p>
<div class="foot"><a class="btn" href="#stores">Compare stores</a></div>`,
    css: `.md{display:flex;gap:8px;margin:14px 0 18px}ol{display:grid;gap:14px;margin-bottom:16px!important}li{display:grid;grid-template-columns:88px minmax(0,1fr);gap:0 12px;align-items:center}li b{grid-area:1/1/3/2;font:800 36px/1 var(--display);font-stretch:58%}li span{grid-area:1/2;font:500 16px/1.3 var(--text)}li i{grid-area:2/2;height:20px;border-radius:4px;width:var(--v);background:var(--border);margin-top:6px}li:first-child i{background:var(--fg)}`,
  };

  S["shop-empty"] = {
    lead: "Sprout alone on black, wondering, over an empty list",
    html: `<div class="top">${back()}</div><div class="who">${pet("hero/sprout-thinking", "Sprout thinking")}</div>
<h1 class="t1"><span data-if="!shopTotal">Nothing on your list</span><span data-if="shopTotal">Your list has started</span></h1>
<p class="sub" data-if="!shopTotal">Build one from your meals, or add one thing.</p><p class="sub" data-if="shopTotal"><b data-text="shopTotal"></b> on it now.</p>
<div class="foot"><a class="btn" data-if="!shopTotal" href="#shop-build-budget">Build a list</a><a class="btn" data-if="shopTotal" href="#shop">See your list</a><a class="btn alt" href="#shop-add">Add one thing</a><button class="btn quiet" data-if="off.salmon" data-set="${cart.map((c) => `off.${c[0]}=`).join(";")}" data-toast="Groceries are back">Bring back the first groceries</button>${nav("shop")}</div>`,
    css: `.who{flex:1 0 220px;display:grid;place-items:center}.who img{width:62cqw;max-width:260px;height:auto;max-height:260px;object-fit:contain}h1,.sub{text-align:center}.sub{margin-top:12px!important;color:var(--text-muted)}`,
  };
  return S;
};
