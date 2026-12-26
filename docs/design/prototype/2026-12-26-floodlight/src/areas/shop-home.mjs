// Shop: the week, batch prep, the pantry, stores, lunch out and the recall notice.
import { groceries } from "./shop.mjs";
export const state = { "s.zip": "12345", "s.area": "home", "pan.tuna": "1", "pan.quinoa": "1", "pan.beans": "1", "pan.lentils": "1", "pan.almonds": "1" };

export default ({ icon, cut, photo, ib, nav, cart, extras, stores, dishes }) => {
  const S = {}, all = groceries(cart, extras), item = (k) => all.find((g) => g.key === k);
  const back = (to = "shop", i = "ArrowLeft", l = "Back") => ib(to, i, l, "data-back");
  const days = [["Sat", "Sat", "26"], ["Sun", "Sun", "27"], ["Mon", "Mon", "28"], ["Tue", "Tue", "29"], ["Wed", "Wed", "30"], ["Thu", "Thu", "31"], ["Fri", "Fri", "1"]];

  S["shop-plan"] = {
    lead: "Seven wide dinner photos, each under a big day name",
    html: `<div class="top">${back()}<a class="chip" href="#shop-batch">${icon("CookingPot", 18)}Batch prep</a></div><h1 class="t2">Plan the week</h1><p class="lab sub">Tap a dinner to pick a new one.</p>
<ol>${days.map(([d, , n], i) => `<li><a href="#recipes" data-set="pday=${d};pslot=dinner"><span data-vis="${i ? `w.${d}` : "dinner"}"></span><span class="w"><b>${i ? d : "Tonight"}<i>${n}</i></b><small data-text="${i ? `w.${d}` : "dinner"}.name"></small></span></a></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#shop-build-budget">Shop for these</a>${nav("shop")}</div>`,
    css: `.sub{margin:8px 0 14px!important}ol{display:grid;gap:4px;margin:0 -16px!important}li a{display:block;position:relative;height:148px;overflow:hidden;background:var(--surface)}li .vis{position:absolute;inset:0 0 0 30%;height:100%}li .vis.cuts{justify-content:center}.w{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;gap:8px;padding:0 16px;background:linear-gradient(to right,var(--background) 32%,rgb(10 10 11/.75) 52%,transparent 80%)}.w b{font:800 56px/.85 var(--display);font-stretch:52%;text-transform:uppercase}.w i{font:500 14px/1 var(--text);font-style:normal;color:var(--text-muted);margin-left:8px;text-transform:none}.w small{width:52%;font:600 14px/1.3 var(--text)}`,
  };

  // Lemon chicken and rice for four: the three-serving recipe times four thirds.
  const need = [["chicken", "600", "g cooked chicken", "about 800 g raw"], ["rice", "720", "g cooked rice", "about 240 g dry"], ["broccoli", "600", "g cooked broccoli", "about 2 heads"], ["lemon", "107", "g lemon", "about 2 lemons"], ["oil", "20", "g olive oil", "4 teaspoons"]];
  const combos = Array.from({ length: 32 }, (_, m) => need.map(([k], i) => [k, !!(m >> i & 1)]));
  S["shop-batch"] = {
    lead: "A giant 4 for the boxes, then the amounts and the cook",
    html: `<div class="top">${back("shop-plan")}</div><div class="hh"><b>4</b><h1>boxes of lemon chicken and rice</h1></div>
<p class="warn" data-if="!ok.lemon-chicken-rice-broccoli">Your food rules leave out this cook. <a class="link" href="#recipes">Find another recipe</a></p>
<div data-if="ok.lemon-chicken-rice-broccoli"><ul class="amt">${need.map(([k, n, what, raw]) => `<li><b>${n}</b><span>${what}<small>${raw}</small></span><em data-if="pan.${k}|new.${k}">In pantry</em><em data-if="!pan.${k} & !new.${k} & on.${k}">On list</em><em class="no" data-if="!pan.${k} & !new.${k} & !on.${k}">Missing</em></li>`).join("")}</ul>
<ol class="do"><li><b>Rice</b>Cook it as the pack says.</li><li><b>Chicken</b>Roast at 425°F (220°C) until the thickest part reads 165°F (74°C).</li><li><b>Broccoli</b>Steam until just tender.</li><li><b>Lemon</b>Squeeze it, mix with the oil and spoon over.</li><li><b>Cool</b>Split into four shallow boxes. Put them in the fridge within 2 hours.</li></ol>
<p class="rule">Keep in the fridge. Eat all four within 3 days of cooking.</p>
<h2 class="lab">Tap each box as you pack it</h2><div class="bx">${["Sun", "Mon", "Tue", "Wed"].map((d, i) => `<button data-toggle="s.box${i}" data-on="s.box${i}">${d}${icon("Check", 22)}</button>`).join("")}</div>
<p class="all" data-if="s.box0 & s.box1 & s.box2 & s.box3">All four packed. Cooked Sunday, the last one is Wednesday.</p></div>
<div class="foot">${combos.map((c) => { const miss = c.filter(([, has]) => !has); const cond = ["ok.lemon-chicken-rice-broccoli", ...c.map(([k, has]) => (has ? `new.${k}` : `!new.${k}`))].join(" & "); return miss.length ? `<a class="btn" data-if="${cond}" href="#shop" data-set="${miss.map(([k]) => `add.${k}=1;off.${k}=`).join(";")}" data-toast="Added to your list">Add what's missing</a>` : `<a class="btn" data-if="${cond}" href="#shop">See your list</a>`; }).join("")}</div>`,
    css: `.hh{display:flex;align-items:flex-end;gap:16px;margin-bottom:20px}.hh b{font:800 56cqw/.76 var(--display);font-stretch:50%;padding-top:.02em}.hh h1{font:800 32px/.95 var(--display);font-stretch:62%;text-transform:uppercase}.amt li{display:grid;grid-template-columns:72px minmax(0,1fr) auto;gap:10px;align-items:center;min-height:60px;border-top:1px solid var(--border)}.amt b{font:800 36px/1 var(--display);font-stretch:55%}.amt span{font:600 14px/1.3 var(--text)}.amt small{display:block;font:400 12px/1.3 var(--text);color:var(--text-muted)}.amt em{font:500 12px/1 var(--text);font-style:normal;color:var(--text-muted)}.amt .no{color:var(--fg);font-weight:700}
.do{margin-top:24px!important}.do li{padding:12px 0;border-top:1px solid var(--border);font:400 16px/1.45 var(--text)}.do b{display:block;font:800 24px/1.1 var(--display);font-stretch:62%;text-transform:uppercase}.rule{margin:12px 0 24px!important;font:800 32px/1 var(--display);font-stretch:62%;text-transform:uppercase}.bx{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:8px}.bx button{display:flex;flex-direction:column;align-items:center;justify-content:space-between;height:112px;padding:14px 0;border-radius:var(--r-sm);background:var(--raised);font:800 28px/1 var(--display);font-stretch:62%;text-transform:uppercase}.bx svg{opacity:.2}.bx [aria-pressed=true]{background:var(--fg);color:var(--on-light)}.bx [aria-pressed=true] svg{opacity:1}.all{margin-top:14px!important;font:600 16px/1.4 var(--text)}.warn{font:500 20px/1.4 var(--text)}`,
  };

  const shelf = [["Running low", [["oil", "Olive oil", "olive-oil", "A splash"], ["oats", "Rolled oats", "oatmeal-cooked", "1 bowl"], ["bread", "Wheat bread", "whole-wheat-bread", "2 slices"]]], ["Enough for now", [["tuna", "Canned tuna", "tuna-canned-in-water-light", "3 cans"], ["quinoa", "Quinoa", "quinoa-cooked", "2 cups"], ["beans", "Black beans", "black-beans-cooked", "2 cans"], ["lentils", "Lentils", "lentils-cooked", "2 lb"], ["brown", "Brown rice", "brown-rice-cooked", "3 lb"], ["almonds", "Almonds", "almonds", "1 bag"]]]];
  // What the sample photo finds: key, name, cut-out, how many, unit.
  const seen = [["tuna", "Canned tuna", "tuna-canned-in-water-light", 2, "cans"], ["banana", "Bananas", "banana", 4, "whole"], ["avocado", "Avocado", "avocado", 2, "whole"], ["eggs", "Eggs", "egg-whole-large", 6, "eggs"], ["bread", "Wheat bread", "whole-wheat-bread", 8, "slices"], ["apple", "Apples", "apple-with-skin", 3, "whole"]];
  const fig = (art, name, q) => `<figure>${art ? cut(art, "") : ""}<figcaption>${name}<small>${q}</small></figcaption></figure>`;
  S.pantry = {
    lead: "Food standing in rows on black, what is running low first",
    html: `<div class="top">${back()}<a class="chip" href="#pantry-snap">${icon("Camera", 18)}Add by photo</a></div><h1 class="t1">Pantry</h1>
<a class="rc" href="#recall" data-if="!s.recall">${icon("TriangleAlert", 24)}<span><b>Sample recall</b><small>Check your frozen spinach</small></span>${icon("ChevronRight", 20)}</a>
<div data-if="s.stocked"><h2>Just bought</h2><div class="row">${all.map((g) => `<div data-if="new.${g.key}">${fig(g.art, g.name, g.qty)}</div>`).join("")}<ul data-each="own"><template><li data-if="got.own.{0}">{0}</li></template></ul></div></div>
<div data-if="s.snapped"><h2>From your photo</h2><div class="row">${seen.map(([k, n, art, q, u]) => `<div data-if="ph.${k}">${fig(art, n, `<span data-text="pq.${k}" data-or="${q}">${q}</span> ${u}`)}</div>`).join("")}</div></div>
${shelf.map(([t, items], s) => `<h2>${t}</h2><div class="row">${items.map(([k, n, art, q]) => `<div>${fig(art, n, q)}${s ? "" : `<button class="chip" data-set="off.${k}=" data-toggle="add.${k}" data-on="add.${k}" aria-label="Add ${n.toLowerCase()} to your list"><span data-if="!add.${k}">Add</span><span data-if="add.${k}">On list</span></button>`}</div>`).join("")}</div>`).join("")}
<div data-if="s.recall!=out"><h2>Freezer</h2><div class="row"><div>${fig("spinach-cooked", "Frozen spinach", "10 oz")}</div></div></div>
<div class="foot"><a class="btn" href="#pantry-cook">Cook what you have</a>${nav("shop")}</div>`,
    css: `.rc{display:grid;grid-template-columns:24px minmax(0,1fr) 20px;gap:12px;align-items:center;min-height:64px;margin-top:14px;border-block:1px solid var(--border)}.rc>svg:first-child{color:var(--danger)}.rc b{display:block;font:700 16px/1.3 var(--text);color:var(--danger)}.rc small{display:block;font:500 14px/1.3 var(--text)}h2{margin:28px 0 8px!important;font:800 28px/1 var(--display);font-stretch:62%;text-transform:uppercase}.row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 8px}.row>div{display:flex;flex-direction:column;align-items:center}.row ul{grid-column:1/4;font:600 16px/1.6 var(--text)}figure{display:flex;flex-direction:column;align-items:center;text-align:center;font:600 14px/1.25 var(--text)}figure img{width:100%;height:92px;object-fit:contain;margin-bottom:6px}figcaption small{display:block;font:400 12px/1.4 var(--text);color:var(--text-muted)}.row .chip{margin-top:6px}`,
  };

  S["pantry-snap"] = {
    lead: "The instruction as tall as a hand over one round shutter",
    html: `<div class="top">${back("pantry", "X", "Close camera")}<a class="chip" href="#pantry-check">${icon("Image", 18)}Use a photo</a></div>
<h1>One shelf at a time</h1><ul><li>Turn labels to the front.</li><li>Get close enough to read them.</li><li>Check what we find before it is saved.</li></ul>
<p class="lab">This prototype takes no real photo. It shows a sample result.</p>
<div class="foot"><a class="shut" href="#pantry-check" aria-label="Take the photo">${icon("Camera", 32)}</a></div>`,
    css: `h1{font:800 33cqw/.82 var(--display);font-stretch:52%;text-transform:uppercase;margin-bottom:24px!important}ul{margin-bottom:12px!important}li{padding:12px 0;border-top:1px solid var(--border);font:500 16px/1.4 var(--text)}.shut{display:grid;place-items:center;width:96px;height:96px;margin:0 auto;border-radius:99px;background:var(--primary);color:var(--on-primary)!important;box-shadow:0 0 0 6px var(--background),0 0 0 9px var(--fg)}.foot{padding-bottom:28px!important}`,
  };

  const keep = seen.map(([k]) => `ph.${k}=;ph.${k}=$s.pc.${k};pq.${k}=$s.q.${k}`).join(";");
  S["pantry-check"] = {
    lead: "A two-up grid of found foods, each with its own count",
    html: `<div class="top">${back("pantry-snap")}<button class="chip" data-set="${seen.map(([k]) => `s.pc.${k}=1`).join(";")}">Tick all six</button></div><h1 class="t2">Is this right?</h1><p class="lab sub">A sample result. Tick what is right and fix the counts.</p>
<div class="gr">${seen.map(([k, n, art, q, u]) => `<section><button class="pk" data-toggle="s.pc.${k}" data-on="s.pc.${k}" aria-label="${n} is right">${cut(art, "")}<i>${icon("Check", 20)}</i><b>${n}</b></button><div><button aria-label="One less ${n.toLowerCase()}" data-step="s.q.${k}" data-by="-1" data-min="1" data-from="${q}">${icon("Minus", 20)}</button><p><b data-text="s.q.${k}" data-or="${q}">${q}</b>${u}</p><button aria-label="One more ${n.toLowerCase()}" data-step="s.q.${k}" data-by="1" data-max="99" data-from="${q}">${icon("Plus", 20)}</button></div></section>`).join("")}</div>
<div hidden>${seen.map(([k]) => `<i data-row="pc|1|0|0|0" data-if="s.pc.${k}"></i>`).join("")}</div>
<div class="foot"><a class="btn" data-if="sum.pc.n" href="#pantry" data-set="s.snapped=1;${keep}" data-toast="Saved to your pantry">Save <span data-text="sum.pc.n"></span> to my pantry</a><a class="btn alt" data-if="!sum.pc.n" href="#pantry">Save nothing</a></div>`,
    css: `.sub{margin:8px 0 14px!important}.gr{display:grid;grid-template-columns:1fr 1fr;gap:8px}.gr section{border-radius:var(--r-md);background:var(--surface);overflow:hidden}.pk{position:relative;display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;padding:12px 8px 8px;text-align:center;border-radius:var(--r-md)}.pk img{width:100%;height:88px;object-fit:contain}.pk b{font:600 14px/1.25 var(--text)}.pk i{position:absolute;top:8px;right:8px;width:32px;height:32px;border-radius:99px;box-shadow:inset 0 0 0 2px var(--text-muted);display:grid;place-items:center;color:transparent}.pk[aria-pressed=true]{box-shadow:inset 0 0 0 3px var(--fg)}.pk[aria-pressed=true] i{background:var(--fg);box-shadow:none;color:var(--on-light)}section>div{display:flex;align-items:center;justify-content:space-between}section>div button{width:44px;height:56px;display:grid;place-items:center}section p{text-align:center;font:400 12px/1.2 var(--text);color:var(--text-muted)}section p b{display:block;font:800 28px/1 var(--display);font-stretch:65%;color:var(--fg)}`,
  };

  const places = [["corner", "0.4", "Small market", "Open until 10 PM"], ["hill", "1.2", "Supermarket", "Open until 9 PM"], ["bay", "2.1", "Discount grocery", "Open until 11 PM"]];
  S.stores = {
    lead: "Your whole list's total at three stores, in towering figures",
    html: `<div class="top">${back()}<a class="chip" href="#stores-near">${icon("MapPin", 18)}Near you</a></div><h1 class="lab">Stores, same <span data-text="shopTotal">8</span> things</h1>
<div class="st">${[["bay", "2.1"], ["corner", "0.4"], ["hill", "1.2"]].map(([s, mi]) => `<button data-set="store=${s}" data-on="store=${s}"><b>$<span data-text="trip.${s}"></span></b><span>${stores[s][0]}, ${mi} mi</span>${s === "bay" ? `<em>Lowest total</em>` : `<em>$<i data-calc="trip.${s} - trip.bay" data-dp="2"></i> more</em>`}</button>`).join("")}</div>
<p class="lab">Sample prices. Typed items have no price.</p>
<div class="foot"><a class="btn" href="#store-handoff">Preview a store search</a>${nav("shop")}</div>`,
    css: `.st{margin:4px 0 12px}.st button{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 12px;width:100%;padding:16px 0 14px;border-bottom:1px solid var(--border);text-align:left;color:var(--text-muted)}.st b{grid-column:1/3;font:800 30cqw/.8 var(--display);font-stretch:50%}.st>button>span{font:600 16px/1.3 var(--text)}.st em{font:500 14px/1.4 var(--text);font-style:normal}.st i{font-style:normal}.st [aria-pressed=true]{color:var(--fg)}.st [aria-pressed=true]>span:after{content:", picked"}.st [aria-pressed=true]{box-shadow:inset 0 -4px 0 var(--primary)}`,
  };

  S["stores-near"] = {
    lead: "Your ZIP code in huge digits, then stores by how far",
    html: `<div class="top">${back("stores")}</div><h1 class="lab">Stores near you, by ZIP code</h1>
<input class="zip" data-key="s.zip" inputmode="numeric" maxlength="5" aria-label="ZIP code">
<ul>${places.map(([s, mi, kind, open]) => `<li><button data-set="store=${s}" data-on="store=${s}"><b>${mi}<small>mi</small></b><span><strong>${kind}</strong>${stores[s][0]}<small>${open}</small></span><i>${icon("Check", 22)}</i></button></li>`).join("")}</ul>
<p class="lab">Sample stores. The ZIP does not change them here.</p>
<div class="foot"><a class="btn" href="#stores" data-back>Use this store</a></div>`,
    css: `.zip{width:100%;border:0;border-bottom:4px solid var(--border);border-radius:0;background:none;color:var(--fg);caret-color:var(--primary);outline:0;padding:8px 0;margin:8px 0 20px;font:800 40cqw/.9 var(--display);font-stretch:50%;letter-spacing:.02em}.zip:focus{border-color:var(--primary)}li button{display:grid;grid-template-columns:96px minmax(0,1fr) 32px;gap:12px;align-items:center;width:100%;min-height:104px;border-bottom:1px solid var(--border);text-align:left}li b{font:800 56px/1 var(--display);font-stretch:52%;color:var(--text-muted)}li b small{font:500 14px/1 var(--text);margin-left:3px}li span{font:400 14px/1.4 var(--text)}li strong{display:block;font:600 16px/1.3 var(--text)}li span small{display:block;color:var(--text-muted);font-size:12px}li i{color:transparent}li [aria-pressed=true] b,li [aria-pressed=true] i{color:var(--fg)}ul+p{margin-top:12px!important}`,
  };

  S["store-handoff"] = {
    lead: "Each thing still needed, as a search line in capitals",
    html: `<div class="top">${back("stores", "X", "Close")}<a class="chip" href="#shop-share">Share as text</a></div><h1 class="lab">Search preview for <span data-text="shopName">Corner Market</span></h1>
<p class="no">Nothing is ordered</p><p class="say">These are the words you would search for in the store's app. You shop and pay there.</p>
<ul>${all.map((g) => `<li data-if="need.${g.key}">${icon("Search", 20)}<b>${g.name}</b><small>${g.qty}</small></li>`).join("")}</ul>
<ul data-each="own"><template><li data-if="!got.own.{0}">${icon("Search", 20)}<b>{0}</b></li></template></ul>
<p class="say" data-if="!shopLeft">Nothing left to search for.</p>
<p class="lab" data-if="rules">Foods your rules leave out are not listed. Always read the label.</p>
<div class="foot"><button class="btn" data-if="shopLeft" data-toast="Search words copied">${icon("Copy", 20)}Copy the search words</button><a class="btn alt" href="#shop">Go back to the list</a></div>`,
    css: `.no{margin:12px 0!important;font:800 17cqw/.85 var(--display);font-stretch:52%;text-transform:uppercase}.say{color:var(--text-muted);margin-bottom:20px!important}li{display:grid;grid-template-columns:20px minmax(0,1fr) auto;gap:12px;align-items:center;min-height:56px;border-top:1px solid var(--border)}li svg{color:var(--text-muted)}li b{font:800 28px/1 var(--display);font-stretch:62%;text-transform:uppercase}li small{font:400 14px/1.3 var(--text);color:var(--text-muted)}ul+.lab{margin-top:12px!important}`,
  };

  const lunches = { home: [["4", "Green Bowl Counter", "bowl", "rice-bowl"], ["7", "Harbor Soup Room", "stew", "soup-stew"], ["11", "Corner Deli", "salad", "salad"]], trip: [["3", "Station Kitchen", "poke", "sushi-poke"], ["9", "Park Street Grill", "fish", "white-fish"]] };
  S["lunch-near"] = {
    lead: "Wide lunch photos with the walk in minutes set large",
    html: `<div class="top">${back()}<div class="ar">${[["home", "Home"], ["trip", "Traveling"]].map(([k, l]) => `<button class="chip" data-set="s.area=${k}" data-on="s.area=${k}">${l}</button>`).join("")}</div></div><h1 class="t2">Lunch nearby</h1><p class="lab sub">Sample places. Ask about allergies before you order.</p>
${Object.entries(lunches).map(([a, l]) => `<ol data-if="s.area=${a}">${l.map(([m, place, id, ph]) => { const d = dishes[id]; return `<li data-if="ok.${id}">${photo(ph, d.name)}<p class="min"><b>${m}</b>min walk</p><div><h2>${d.name}</h2><p>${place}, about ${d.kcal} kcal</p><button class="chip" data-food="${d.name}|${d.kcal}|${d.p}|${d.c}|${d.f}" data-set="s.ate.${id}=1" data-if="!s.ate.${id}" data-toast="Added to today">I ate this</button><a class="chip" data-if="s.ate.${id}" href="#today">${icon("Check", 18)}On today</a></div></li>`; }).join("")}</ol><p class="none" data-if="s.area=${a} & ${l.map(([, , id]) => `!ok.${id}`).join(" & ")}">Your food rules leave out every idea here.</p>`).join("")}
<p class="lab">Photos show the kind of dish. Calories are estimates.</p>`,
    css: `.ar{display:flex;gap:6px}.sub{margin:8px 0 16px!important}ol{display:grid;gap:4px;margin:0 -16px 16px!important}li{position:relative;min-height:300px;display:flex;flex-direction:column;justify-content:flex-end}li>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}li:after{content:"";position:absolute;inset:0;background:linear-gradient(rgb(10 10 11/.55),transparent 30%,rgb(10 10 11/.35) 45%,rgb(10 10 11/.95) 78%);pointer-events:none}.min{position:absolute!important;z-index:1;left:16px;top:12px;font:600 14px/1.3 var(--text)}.min b{display:block;font:800 72px/.85 var(--display);font-stretch:52%}li>div{position:relative;z-index:1;padding:90px 16px 16px}h2{font:800 32px/1 var(--display);font-stretch:62%;text-transform:uppercase}li>div p{font:500 14px/1.4 var(--text);margin:6px 0 10px!important}.none{margin-bottom:16px!important}.scr>.lab:last-child{margin-bottom:calc(16px + var(--low))!important}`,
  };

  S.recall = {
    lead: "The lot code to match, huge and red, under the word Sample",
    html: `<div class="top">${back("pantry")}</div><p class="smp">Sample recall</p><h1 class="t1">Do not eat matching spinach</h1><p class="say">This notice is made up to show how one looks. In it, the spinach may carry germs that can make you sick.</p>
<div class="it">${cut("spinach-cooked", "Chopped spinach")}<p><b>Frozen chopped spinach</b>10 oz<br>Best by March 14, 2027</p></div>
<p class="lab">Match this lot code on your pack</p><p class="code">S2214</p>
<ul><li><b>Do not cook it</b>Keep it out of your meals.</li><li><b>Throw it out</b>Or take it back to the store.</li><li><b>Wash the shelf</b>Clean where the pack sat.</li></ul>
<p class="done" data-if="s.recall=out">Removed from your pantry.</p><p class="done" data-if="s.recall=none">You said your lot code is different.</p>
<div class="foot"><a class="btn" data-if="!s.recall" href="#pantry" data-set="s.recall=out" data-toast="Removed from your pantry">Remove it from my pantry</a><a class="btn alt" data-if="!s.recall" href="#pantry" data-set="s.recall=none" data-toast="Notice closed">My code is different</a><a class="btn alt" data-if="s.recall" href="#pantry">Go to your pantry</a></div>`,
    css: `.smp{align-self:flex-start;font:800 24px/1 var(--display);font-stretch:70%;text-transform:uppercase;padding:8px 12px;border:2px solid var(--fg);border-radius:var(--r-sm);margin-bottom:14px!important}.say{margin-top:12px!important;color:var(--text-muted)}.it{display:flex;align-items:center;gap:16px;margin:16px 0;padding:12px 0;border-block:1px solid var(--border)}.it img{width:96px;height:96px;object-fit:contain}.it p{font:400 14px/1.5 var(--text)}.it b{display:block;font:600 16px/1.3 var(--text)}.code{font:800 46cqw/.82 var(--display);font-stretch:50%;color:var(--danger);margin:10px 0 24px!important}li{padding:12px 0;border-top:1px solid var(--border);color:var(--text-muted)}li b{display:block;color:var(--fg);font:800 28px/1.1 var(--display);font-stretch:62%;text-transform:uppercase}.done{font:600 16px/1.4 var(--text);margin:8px 0!important}`,
  };
  return S;
};
