// Food logging, scanning, water, weight, and the foods and rules screens. Every screen is drawn for its own job.
// Logging changes the day: whole dishes use extra+=<id>, single foods use data-food.
export const state = {
  "l.g": "", "l.a": "m", "l.r": "m", "l.v": "m", "l.oil": "1", "l.t": "", "l.typed": "",
  "l.b.chicken": "1", "l.b.rice": "1", "l.said": "", "l.w": "172", "l.rv": "1",
  "l.av.cashew": "1", "l.av.blue": "1", "l.av.eggplant": "1",
  "l.rule.shell": "1", "l.rule.fried": "1", "l.rule.caffeine": "1",
  "l.how": "never", "l.what2": "fried food", "l.when": "at any meal",
  "l.oname": "", "l.gr.protein": "1", "l.kcal": "89", "l.what": "Greek yogurt",
  "l.c.italian": "1", "l.c.japanese": "1", "l.c.mexican": "1",
};

export default ({ icon, photo, cut, ib, nav }) => {
  const S = {};
  const back = (to, name = "ArrowLeft", label = "Back") => ib(to, name, label, "data-back");
  const done = (what, kcal) => `l.what=${what};l.kcal=${kcal}`;

  /* ---------- the way in ---------- */
  S.log = {
    html: `<div class="top">${back("today", "X", "Close")}<span class="lab"><b data-text="kcalLeft">1,483</b> kcal left today</span></div>
<h1 class="t1">Log food</h1>
<a class="find" href="#log-search">${icon("Search", 26)}<span>Search foods</span></a>
<div class="ways">
<a class="plate" href="#photo-plate">${photo("balanced-plate", "")}<b>${icon("Camera", 18)}Snap your plate</b></a>
<a class="code" href="#scan">${icon("ScanBarcode", 40)}<b>Scan a barcode</b></a>
<a class="say" href="#voice">${icon("Mic", 28)}<b>Say it</b></a>
<a class="type" href="#describe">${icon("Keyboard", 28)}<b>Type it</b></a>
<a class="lbl" href="#photo-label">${icon("ScanText", 28)}<b>Read a label</b></a>
<a class="again" href="#log-again">${icon("RotateCcw", 28)}<b>Log again</b></a>
</div>
<div class="more"><a href="#log-build">Build a meal</a><a href="#water">Add water</a><a href="#weight">Log weight</a><a href="#foods">Edit foods</a></div>
<div class="foot">${nav("today")}</div>`,
    css: `.find{display:flex;align-items:center;gap:14px;margin-top:16px;min-height:80px;padding:0 24px;border-radius:99px;border:3px solid var(--primary);font:600 28px/1 var(--text);letter-spacing:-.03em;color:var(--text-muted)}.find svg{color:var(--text-primary)}
.ways{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin-top:16px}.ways a{display:flex;flex-direction:column;justify-content:space-between;gap:10px;min-height:96px;padding:16px;border-radius:20px;background:var(--surface);min-width:0}.ways b{font:600 16px/1.15 var(--text)}
.ways .plate{grid-column:1/5;grid-row:span 2;position:relative;overflow:hidden;min-height:208px;padding:10px;justify-content:flex-end}.plate img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.plate b{position:relative;align-self:flex-start;display:flex;gap:8px;align-items:center;padding:12px 14px;border-radius:99px;background:var(--background);font-size:14px}
.ways .code{grid-column:5/7;grid-row:span 2;background:var(--primary);color:var(--on-primary)}
.ways .say,.ways .type{grid-column:span 3}.ways .say{background:var(--ice)}.ways .lbl,.ways .again{grid-column:span 3}
.more{display:flex;flex-wrap:wrap;justify-content:space-between;column-gap:12px;margin-top:12px}.more a{min-height:48px;display:flex;align-items:center;font:600 16px/1 var(--text);text-decoration:underline;text-underline-offset:5px;text-decoration-thickness:2px}`,
  };

  /* ---------- search: a list of real foods, one plus each ---------- */
  const foods = [
    ["egg-whole-large", "Egg", "1 large", 72, "6.3|0.4|4.8"], ["banana", "Banana", "1 medium", 105, "1.3|27|0.4"], ["chicken-breast-roasted", "Chicken breast", "100 g cooked", 165, "31|0|3.6"],
    ["white-rice-cooked", "White rice", "1 cup cooked", 205, "4.3|44.5|0.4"], ["brown-rice-cooked", "Brown rice", "1 cup cooked", 248, "5.5|51.7|2"], ["oatmeal-cooked", "Oatmeal", "1 cup cooked", 166, "5.9|28.1|3.6"],
    ["salmon-wild-sockeye-cooked", "Salmon", "100 g cooked", 156, "26.5|0|5.6"], ["avocado", "Avocado", "half", 160, "2|8.5|14.7"], ["almonds", "Almonds", "23 nuts", 164, "6|6.1|14.2"],
    ["whole-wheat-bread", "Whole wheat bread", "1 slice", 81, "4|13.8|1.1"], ["apple-with-skin", "Apple", "1 medium", 95, "0.5|25|0.3"], ["broccoli-cooked", "Broccoli", "1 cup cooked", 55, "3.7|11.2|0.6"],
    ["tofu-firm", "Firm tofu", "100 g", 144, "17.3|2.8|8.7"], ["blueberries", "Blueberries", "1 cup", 84, "1.1|21.5|0.5"], ["peanut-butter", "Peanut butter", "1 tbsp", 95, "3.6|3.1|8.2"],
  ];
  const add = (n, kcal, m) => `data-food="${n}|${kcal}|${m}" data-toast="Added ${n.toLowerCase()}"`;
  S["log-search"] = {
    html: `<div class="top">${back("log")}<h1 class="t3">Search foods</h1><span></span></div>
<label class="q">${icon("Search", 22)}<input data-filter="lfood" type="search" placeholder="Egg, rice, banana" aria-label="Search foods"></label>
<ul data-list="lfood">
<li class="last" data-k="greek yogurt plain nonfat"><a href="#log-portion" aria-label="Set the amount of Greek yogurt">${cut("greek-yogurt-plain-nonfat", "", "cutout")}<span><small>You had this last time</small><b>Greek yogurt</b><em>Set the amount</em></span></a><button class="plus" aria-label="Add 100 kcal of Greek yogurt" ${add("Greek yogurt", 100, "17|6|1")}>${icon("Plus", 24)}</button></li>
${foods.map(([c, n, u, k, m]) => `<li data-k="${n}"><button aria-label="Add ${u} of ${n}, ${k} kcal" ${add(n, k, m)}><i>${cut(c, "", "cutout")}</i><span><b>${n}</b><small>${u}, ${k} kcal</small></span><u>${icon("Plus", 22)}</u></button></li>`).join("")}
</ul>
<div class="nil" data-none="lfood" hidden><p class="t2">No food by that name</p><p class="soft">Add it from its label, or try a shorter word.</p><a class="btn" href="#food-label">Type in a label</a></div>
<div class="foot"><div class="cap"><span><b data-text="kcalLeft">1,483</b> kcal left<small>Tap a plus to add one</small></span><a class="go" data-if="l.added" href="#today">See your day</a></div></div>`,
    css: `.q{display:flex;align-items:center;gap:12px;min-height:56px;padding:0 20px;border-radius:99px;background:var(--surface)}.q input{flex:1;min-width:0;height:44px;border:0;background:none;font:500 16px/1 var(--text);color:inherit}
ul{margin-top:12px!important}li>button{display:grid;grid-template-columns:76px 1fr 44px;gap:14px;align-items:center;width:100%;min-height:80px}i{display:grid;place-items:center;height:68px;border-radius:20px;background:var(--surface)}i img{width:60px;height:52px}li b{display:block;font:600 16px/1.25 var(--text)}li small{display:block;font:500 14px/1.4 var(--text);color:var(--soft)}u{width:44px;height:44px;border-radius:99px;border:2px solid var(--border);display:grid;place-items:center}
.last{display:flex;align-items:flex-end;justify-content:space-between;gap:8px;margin-bottom:8px;padding:16px;border-radius:32px;background:var(--ice)}.last a{display:grid;grid-template-columns:96px 1fr;gap:12px;align-items:center;min-width:0}.last img{width:96px;height:96px}.last a small{color:var(--fg)}.last a b{font:600 20px/1.2 var(--text);letter-spacing:-.02em;margin:2px 0}.last em{font:600 14px/1.6 var(--text);text-decoration:underline;text-underline-offset:4px}.last>.plus{flex:none;width:52px;height:52px;min-height:0;border-radius:99px;background:var(--primary);color:var(--on-primary);display:grid;grid-template-columns:1fr;place-items:center;padding:0}
.nil{display:grid;gap:12px;padding:32px 0}.nil[hidden]{display:none}`,
  };

  /* ---------- amount: a keypad ---------- */
  S["log-portion"] = {
    html: `<div class="top">${back("log-search", "X", "Close")}<span class="lab">Plain, nonfat</span></div>
<div class="who">${cut("greek-yogurt-plain-nonfat", "Greek yogurt", "cutout")}<h1 class="t2">Greek yogurt</h1></div>
<p class="amt"><span data-if="!l.g">150</span><span data-if="l.g" data-text="l.g"></span><small>g</small></p>
<p class="sum"><b data-if="!l.g">89</b><b data-if="l.g" data-amt="59" data-per="l.g/100">89</b> kcal<i></i><b data-if="!l.g">15</b><b data-if="l.g" data-amt="10" data-per="l.g/100">15</b> g protein</p>
<div class="pad">${["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => `<button data-type="l.g" data-ch="${n}" data-len="3">${n}</button>`).join("")}<button class="c" data-set="l.g=">Clear</button><button data-if="l.g" data-type="l.g" data-ch="0" data-len="3">0</button><span data-if="!l.g"></span><button aria-label="Delete a digit" data-type="l.g" data-ch="back">${icon("Delete", 28)}</button></div>
<div class="foot"><a class="btn" href="#logged" data-food="Greek yogurt|59|10.2|3.6|0.4" data-times="l.g/100/150">Log <span data-text="l.g" data-or="150">150</span> g</a></div>`,
    css: `.who{display:flex;align-items:center;gap:12px}.who img{width:72px;height:64px}
.amt{display:flex;align-items:baseline;justify-content:center;gap:8px;margin-top:auto!important;padding-top:12px!important;font:300 120px/.9 var(--text);letter-spacing:-.055em;font-variant-numeric:lining-nums tabular-nums}.amt small{font:500 20px/1 var(--text);letter-spacing:0;color:var(--soft)}
.sum{display:flex;justify-content:center;align-items:center;gap:8px;margin:12px 0!important;font:500 16px/1.2 var(--text);color:var(--soft)}.sum b{color:var(--fg)}.sum i{width:4px;height:4px;border-radius:99px;background:currentColor}
.pad{display:grid;grid-template-columns:repeat(3,1fr)}.pad button{height:60px;display:grid;place-items:center;font:400 32px/1 var(--text);border-radius:99px}.pad button:active{background:var(--surface)}.pad .c{font:600 16px/1 var(--text)}
.foot{padding-top:12px}`,
  };

  /* ---------- build a meal: the total sits on top ---------- */
  const parts = [["chicken", "Chicken", "chicken-breast-roasted", "150 g", 248, 46, 0, 5.4], ["rice", "Rice", "white-rice-cooked", "1 cup", 205, 4, 44.5, 0.4], ["broccoli", "Broccoli", "broccoli-cooked", "1 cup", 55, 4, 11.2, 0.6], ["avocado", "Avocado", "avocado", "half", 160, 2, 8.5, 14.7], ["egg", "Egg", "egg-whole-large", "1 large", 72, 6, 0.4, 4.8], ["beans", "Black beans", "black-beans-cooked", "half cup", 114, 8, 20.4, 0.5]];
  const sets = Array.from({ length: 64 }, (_, m) => {
    const on = parts.filter((_, i) => m & (1 << i));
    return { if: parts.map(([k], i) => `${m & (1 << i) ? "" : "!"}l.b.${k}`).join("&"), n: on.length, k: on.reduce((a, p) => a + p[4], 0), p: on.reduce((a, p) => a + p[5], 0), m: [5, 6, 7].map((i) => Math.round(on.reduce((a, p) => a + p[i], 0))).join("|") };
  });
  S["log-build"] = {
    html: `<div class="top">${back("log", "X", "Close")}<h1 class="lab">Build a meal</h1></div>
<div class="tot">${sets.map((s) => `<div data-if="${s.if}"><b>${s.k}</b><span>kcal, ${s.p} g protein, ${s.n} ${s.n === 1 ? "food" : "foods"}</span></div>`).join("")}</div>
<ul>${parts.map(([k, n, c, u, kc]) => `<li data-if="l.b.${k}">${cut(c, "", "cutout")}<span><b>${n}</b><small>${u}, ${kc} kcal</small></span><button aria-label="Take ${n.toLowerCase()} off" data-set="l.b.${k}=">${icon("X", 20)}</button></li>`).join("")}</ul>
<p class="empty soft" data-if="${parts.map(([k]) => `!l.b.${k}`).join("&")}">Your plate is empty. Add a food below.</p>
<div class="foot"><div class="shelf">${parts.map(([k, n, c]) => `<button data-toggle="l.b.${k}" data-on="l.b.${k}=1" aria-label="${n}">${cut(c, "", "cutout")}<span>${n}</span></button>`).join("")}</div>
${sets.map((s) => s.n ? `<a class="btn" data-if="${s.if}" href="#logged" data-food="Your meal|${s.k}|${s.m}">Log this meal</a>` : "").join("")}<a class="btn soft" data-if="${parts.map(([k]) => `!l.b.${k}`).join("&")}" href="#log-search">Search all foods</a></div>`,
    css: `.tot b{display:block;font:300 120px/.9 var(--text);letter-spacing:-.055em;margin-left:-5px}.tot span{display:block;margin-top:10px;font:500 16px/1.3 var(--text);color:var(--soft)}
ul{margin-top:20px!important;border-top:3px solid var(--primary)}li{display:grid;grid-template-columns:56px 1fr 44px;gap:12px;align-items:center;min-height:68px;border-bottom:1px solid var(--border)}li img{width:56px;height:48px}li b{display:block;font:600 16px/1.2 var(--text)}li small{font:500 14px/1.3 var(--text);color:var(--soft)}li button{width:44px;height:44px;display:grid;place-items:center}.empty{padding:20px 0!important}
.shelf{display:grid;grid-template-columns:repeat(6,1fr);margin:0 0 4px}.shelf button{display:flex;flex-direction:column;align-items:center;gap:4px;min-height:72px;padding:6px 0;border-radius:12px;font:500 12px/1.15 var(--text);text-align:center}.shelf img{width:40px;height:36px}.shelf [aria-pressed=true]{background:var(--surface);font-weight:700}`,
  };

  /* ---------- again: a diary of past meals ---------- */
  const past = [["Yesterday", "Friday, December 25", [["Breakfast", "yogurt", "Yogurt and fruit", 278, "yogurt-fruit"], ["Lunch", "poke", "Tuna poke bowl", 540, "sushi-poke"], ["Dinner", "stew", "Beef stew", 496, "soup-stew"]]], ["Thursday", "December 24", [["Lunch", "salad", "Avocado and leaf salad", 455, "salad"], ["Dinner", "pastad", "Tomato pasta", 582, "pasta"]]], ["Wednesday", "December 23", [["Breakfast", "oats", "Oats and berries", 434, "oats-porridge"], ["Dinner", "fish", "White fish and spinach", 398, "white-fish"]]]];
  S["log-again"] = {
    html: `<div class="top">${back("log")}</div><h1 class="t1">Log it again</h1>
${past.map(([d, date, meals], i) => `<section class="day d${i}"><h2>${d}<small>${date}</small></h2><div class="${i ? "pair" : "strip reel"}">${meals.map(([slot, id, n, k, ph]) => `<a href="#logged" data-set="extra+=${id};${done(n, k)}" aria-label="Log ${n} again">${photo(ph, n)}<small>${slot}, ${k} kcal</small><b>${n}</b><em>${icon("Plus", 16)}Log</em></a>`).join("")}</div></section>`).join("")}
<div class="foot"></div>`,
    css: `.day{margin-top:24px}h2{display:flex;justify-content:space-between;align-items:baseline;gap:12px;font:600 20px/1.2 var(--text)!important;border-bottom:1px solid var(--border);padding-bottom:8px!important;margin-bottom:12px!important}h2 small{font:500 14px/1 var(--text);color:var(--soft)}
section a{position:relative;display:block;min-width:0}a img{width:100%;height:150px;object-fit:cover;border-radius:20px}a small{display:block;margin-top:8px;font:500 14px/1.3 var(--text);color:var(--soft)}a b{display:block;font:600 16px/1.25 var(--text)}em{position:absolute;right:8px;top:8px;display:flex;align-items:center;gap:6px;height:36px;padding:0 14px 0 10px;border-radius:99px;background:var(--background);font:600 14px/1 var(--text)}
.reel a{width:200px}.reel img{height:236px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}`,
  };

  /* ---------- barcode ---------- */
  S.scan = {
    tone: "black",
    html: `<div class="top">${back("log", "X", "Close")}<h1 class="t3">Scan a barcode</h1><button class="ib" aria-label="Turn the light on or off" data-toggle="l.torch" data-on="l.torch=1">${icon("Flashlight", 22)}</button></div>
<a class="view" href="#scan-found" aria-label="Read the code on this Greek yogurt">${cut("greek-yogurt-plain-nonfat", "", "cutout")}<i></i><span>Greek yogurt in view. Tap to read it.</span></a>
<p class="soft" data-if="!l.torch">Hold the bars flat under the yellow line.</p><p class="soft" data-if="l.torch">Light is on. Hold the bars under the yellow line.</p>
<div class="foot"><a class="btn white" href="#scan-missing">Type the number instead</a></div>`,
    css: `.view{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;min-height:360px;border-radius:32px;background:var(--surface);margin-bottom:16px}.view img{width:78%;max-height:260px}.view i{position:absolute;left:-16px;right:-16px;top:50%;height:4px;background:var(--yellow);box-shadow:0 0 18px 4px rgb(255 201 23/.6)}.view span{position:absolute;bottom:16px;padding:12px 18px;border-radius:99px;background:var(--capsule);color:var(--on-primary);font:600 14px/1.2 var(--text);text-align:center}p{text-align:center}`,
  };
  S["scan-found"] = {
    over: "scan",
    html: `<div class="hd"><h1 class="t2">Greek yogurt</h1>${`<button class="ib" aria-label="Close" data-close>${icon("X", 22)}</button>`}</div><p class="soft">Plain, nonfat. One 170 g cup.</p>
<div class="prod">${cut("greek-yogurt-plain-nonfat", "Greek yogurt", "cutout")}<dl><div class="big"><dt>kcal</dt><dd>100</dd></div><div><dt>Protein</dt><dd>17 g</dd></div><div><dt>Carbs</dt><dd>6 g</dd></div><div><dt>Fat</dt><dd>1 g</dd></div></dl></div>
<p class="ok">${icon("Check", 20)}Fits your food rules. Has milk.</p>
<a class="btn" href="#logged" data-food="Greek yogurt|100|17|6|1">Log one cup</a><a class="link" href="#log-portion">Change the amount</a>`,
    css: `.hd{display:flex;justify-content:space-between;align-items:center}.prod{display:grid;grid-template-columns:1fr 132px;gap:16px;align-items:center;margin:16px 0}.prod>img{width:100%;height:200px}dl{border-top:8px solid var(--primary)}dl div{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);font:500 14px/1.2 var(--text)}dd{font-weight:700}.big dd{font:300 40px/1 var(--text);letter-spacing:-.04em}
.ok{display:flex;gap:10px;align-items:center;padding:12px 16px!important;margin-bottom:12px!important;border-radius:12px;background:var(--surface);font:600 14px/1.3 var(--text)}.link{display:flex;justify-content:center;margin-top:4px}`,
  };
  S["scan-missing"] = {
    tone: "grey",
    html: `<div class="top">${back("scan")}</div><h1 class="t1">We don't know this one</h1><p class="soft">Nothing matched the code below. Nothing was logged.</p>
<label class="num"><span>Barcode number</span><input inputmode="numeric" value="0 36000 29145 2" aria-label="Barcode number"></label>
<a class="again" href="#scan" data-back>${icon("RotateCcw", 20)}Try again</a>
<div class="two"><a href="#food-label">${icon("NotebookPen", 30)}<b>Type the label</b><span>Saved for next time</span></a><a href="#log-search">${icon("Search", 30)}<b>Search by name</b><span>Pick a close food</span></a></div><div class="foot"></div>`,
    css: `h1+p{margin-top:12px!important}.num{display:block;margin-top:40px;border-bottom:3px solid var(--primary);padding-bottom:8px}.num span{font:500 14px/1 var(--text);color:var(--soft)}.num input{width:100%;height:64px;border:0;background:none;color:inherit;font:300 36px/1 var(--text);letter-spacing:-.02em;font-variant-numeric:tabular-nums}.again{display:inline-flex;align-self:flex-start;gap:10px;align-items:center;min-height:52px;font:600 16px/1 var(--text)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:auto;padding-top:24px}.two a{display:flex;flex-direction:column;gap:8px;min-height:176px;padding:20px;border-radius:32px;background:var(--background)}.two b{margin-top:auto;font:600 20px/1.15 var(--text);letter-spacing:-.02em}.two span{font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  /* ---------- camera ---------- */
  S["photo-plate"] = {
    tone: "black",
    html: `<div class="cam">${photo("balanced-plate", "Chicken, rice and roast vegetables in the camera")}<div class="top">${back("log", "X", "Close")}<h1>Fill the frame with your plate</h1></div></div>
<div class="ctl"><a class="side" href="#describe">${icon("Keyboard", 24)}Type it</a><a class="shut" href="#check-log" aria-label="Take the photo"><i></i></a><a class="side" href="#photo-label">${icon("ScanText", 24)}Read label</a></div>`,
    css: `&{padding-bottom:0}.cam{position:relative;flex:1!important;min-height:0;margin:calc(var(--top)*-1) -16px 0}.cam>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.cam .top{position:absolute;left:16px;right:16px;top:var(--top)}.cam .ib{background:var(--background);color:var(--text-primary)!important}h1{padding:12px 16px!important;border-radius:99px;background:var(--background);color:var(--text-primary);font:600 14px/1.2 var(--text)}
.ctl{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;justify-items:center;padding:20px 0 calc(24px + var(--low))}.side{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-width:64px;min-height:56px;font:600 14px/1 var(--text)}.shut{width:84px;height:84px;border-radius:99px;border:4px solid var(--on-primary);display:grid;place-items:center}.shut i{width:64px;height:64px;border-radius:99px;background:var(--yellow)}.shut:active i{transform:scale(.9)}`,
  };
  S["photo-label"] = {
    tone: "black",
    html: `<div class="top">${back("log", "X", "Close")}<button class="ib" aria-label="Turn the light on or off" data-toggle="l.torch" data-on="l.torch=1">${icon("Flashlight", 22)}</button></div>
<h1 class="t1">Point at the label</h1><p class="soft">Show serving size, calories, protein, carbs and fat.</p>
<div class="frame">${photo("yogurt", "A jar of yogurt in the camera")}</div>
<div class="foot"><a class="go" href="#food-label" data-set="l.oname=Scanned food">${icon("Camera", 20)}Read this label</a><a class="btn white" href="#food-label">Type it instead</a></div>`,
    css: `h1{margin-top:4px!important}h1+p{margin:10px 0 20px!important}.frame{position:relative;flex:1!important;min-height:280px;margin-bottom:12px}.frame img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:32px}.foot .go{margin:0 8px}`,
  };

  /* ---------- voice ---------- */
  const words = "I had grilled chicken, about a cup of rice, some broccoli and peppers, and a spoon of olive oil".split(" ");
  S.voice = {
    tone: "black",
    html: `<div class="top">${back("log", "X", "Close")}<h1 class="lab">Say what you ate</h1></div>
<p class="ask" data-if="!l.said">Tap the mic and talk the way you would to a friend.</p>
<div class="said" data-on="l.said=1">${words.map((w) => `<span>${w}</span>`).join(" ")}</div>
<div class="meter" data-on="l.said=1">${[20, 34, 58, 40, 72, 96, 62, 44, 80, 52, 30, 66, 90, 48, 26, 56, 38, 22].map((h) => `<i style="--v:${h}%"></i>`).join("")}</div>
<div class="foot"><button class="mic" data-if="!l.said" data-set="l.said=1" aria-label="Start talking">${icon("Mic", 40)}</button><div class="two" data-if="l.said"><button class="btn white" data-set="l.said=">Start over</button><a class="go" href="#check-log" data-set="l.said=">Check it</a></div></div>`,
    css: `.ask{font:500 40px/1.12 var(--text);letter-spacing:-.035em;color:var(--on-primary-muted)}.said{font:500 40px/1.16 var(--text);letter-spacing:-.035em}.said:not([data-lit]){height:0;overflow:hidden;visibility:hidden}.said span{display:inline-block;max-width:100%;opacity:0;transition:opacity .25s}.said[data-lit] span{opacity:1;transition:opacity .3s}
${words.map((_, i) => `.said[data-lit] span:nth-child(${i + 1}){transition-delay:${(i * 0.16).toFixed(2)}s}`).join("")}
.meter{display:flex;align-items:center;justify-content:center;gap:8px;height:96px;margin:auto 0 0!important;padding-top:8px}.meter i{width:8px;height:8px;border-radius:99px;background:var(--track);transition:height .4s,background .4s}.meter[data-lit] i{height:var(--v);background:var(--yellow)}
.foot{display:grid;justify-items:center}.mic{width:104px;height:104px;border-radius:99px;background:var(--yellow);color:var(--text-primary);display:grid;place-items:center;margin-bottom:12px}.two{display:grid;grid-template-columns:1fr 1.3fr;gap:8px;width:100%;padding:0 8px}.two .btn{margin:0}`,
  };

  /* ---------- typing ---------- */
  S.describe = {
    html: `<div class="top">${back("log", "X", "Close")}<a class="chip" href="#voice">${icon("Mic", 18)}Say it</a></div><h1 class="lab">Type what you ate</h1>
<textarea data-key="l.typed" aria-label="What you ate" placeholder="Grilled chicken, a cup of rice and broccoli" autofocus></textarea>
<div class="foot"><p class="lab">Amounts help, like 2 eggs or 1 cup.</p><a class="btn" data-if="l.typed" href="#check-log">Check it</a><p class="btn soft" data-if="!l.typed">Type something first</p></div>`,
    css: `textarea{flex:1!important;min-height:240px;width:100%;margin-top:12px;padding:0;border:0;background:none;resize:none;color:inherit;font:500 40px/1.15 var(--text);letter-spacing:-.035em;caret-color:var(--primary)}textarea::placeholder{color:var(--text-muted);opacity:1}.foot .lab{padding:0 8px!important}`,
  };

  /* ---------- check the guesses ---------- */
  const guess = [["a", "Grilled chicken", "chicken-breast-roasted", [["s", "110 g", 182, 34, 0, 4], ["m", "150 g", 248, 46, 0, 5], ["l", "200 g", 330, 62, 0, 7]]], ["r", "White rice", "white-rice-cooked", [["s", "120 g", 156, 3, 34, 0], ["m", "180 g", 234, 5, 51, 1], ["l", "250 g", 325, 7, 71, 1]]], ["v", "Broccoli and peppers", "broccoli-cooked", [["s", "80 g", 30, 2, 6, 0], ["m", "140 g", 55, 4, 11, 1], ["l", "200 g", 78, 5, 16, 1]]]];
  const drafts = [];
  for (const [ak, , , av] of [guess[0]]) for (const a of av) for (const r of guess[1][3]) for (const v of guess[2][3]) for (const oil of ["1", ""])
    drafts.push({ if: `l.a=${a[0]}&l.r=${r[0]}&l.v=${v[0]}&${oil ? "" : "!"}l.oil`, k: a[2] + r[2] + v[2] + (oil ? 119 : 0), p: a[3] + r[3] + v[3], cf: `${a[4] + r[4] + v[4]}|${a[5] + r[5] + v[5] + (oil ? 14 : 0)}` });
  S["check-log"] = {
    html: `<div class="top">${back("log", "X", "Close")}<span class="lab">Nothing is logged yet</span></div><h1 class="t1">Check this first</h1>
<ul>${guess.map(([key, n, c, opts]) => `<li><div class="h">${cut(c, "", "cutout")}<b>${n}</b>${opts.map(([v, , k]) => `<span data-if="l.${key}=${v}">${k} kcal</span>`).join("")}</div><div class="seg">${opts.map(([v, l]) => `<button data-set="l.${key}=${v}" data-on="l.${key}=${v}">${l}</button>`).join("")}</div></li>`).join("")}
<li class="oil"><div class="h">${cut("olive-oil", "", "cutout")}<b>Olive oil, 1 tbsp</b><span data-if="l.oil">119 kcal</span></div><p>A guess. Oil is hard to see.</p><div class="seg"><button data-set="l.oil=1" data-on="l.oil=1">It was there</button><button data-set="l.oil=" data-on="l.oil=">No oil</button></div></li></ul>
<div class="foot">${drafts.map((d) => `<div class="cap" data-if="${d.if}"><span>${d.k} kcal<small>${d.p} g protein</small></span><a class="go" href="#logged" data-food="Chicken and rice|${d.k}|${d.p}|${d.cf}">Log it</a></div>`).join("")}</div>`,
    css: `ul{margin-top:16px!important}li{padding:12px 0;border-top:1px solid var(--border)}.h{display:grid;grid-template-columns:48px 1fr auto;gap:12px;align-items:center}.h img{width:48px;height:44px}.h b{font:600 16px/1.2 var(--text)}.h span{font:600 14px/1 var(--text)}.seg{display:flex;margin-top:8px;padding:4px;border-radius:99px;background:var(--surface)}.seg button{flex:1;min-height:44px;text-align:center;border-radius:99px;font:600 14px/1 var(--text)}.seg [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.oil p{margin-top:6px!important;font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  S.logged = {
    over: "log",
    html: `<h1 class="lab">Logged</h1><p class="big">+<span data-text="l.kcal">89</span></p><p class="what">kcal from <b data-text="l.what">Greek yogurt</b></p>
<div class="day"><p><b data-text="kcalEaten">712</b> eaten</p><p><b data-text="kcalLeft">1,483</b> left</p></div><i class="bar"><i data-bar="kcalPct"></i></i>
<a class="btn" href="#today">See your day</a><a class="btn soft" href="#log">Log something else</a>`,
    css: `.big{margin:8px 0 0 -4px!important;font:300 112px/.95 var(--text);letter-spacing:-.055em;font-variant-numeric:lining-nums tabular-nums}.what{font:500 16px/1.3 var(--text);color:var(--soft)}.what b{color:var(--fg)}.day{display:flex;justify-content:space-between;margin:24px 0 8px;font:500 14px/1.2 var(--text);color:var(--soft)}.day b{font:600 20px/1 var(--text);color:var(--fg);margin-right:4px}.bar{height:16px;margin-bottom:24px}.btn+.btn{margin-top:8px}`,
  };

  /* ---------- water and weight ---------- */
  S.water = {
    html: `<div class="top">${back("today")}<h1 class="t3">Water</h1><a class="chip" href="#log">Log food</a></div>
<p class="num"><b data-text="water">4</b><span>of 8 cups<small data-if="waterLeft!=0"><span data-text="waterLeft">4</span> to go</small><small data-if="waterLeft=0">Goal met. Nice work.</small></span></p>
<div class="tank" data-bar="waterPct"><i></i><ol>${[8, 7, 6, 5, 4, 3, 2, 1].map((n) => `<li>${n}</li>`).join("")}</ol></div>
<div class="foot"><div class="act"><button class="less" aria-label="Take one cup back" data-step="water" data-by="-1" data-min="0">${icon("Minus", 26)}</button><button class="btn" data-step="water" data-by="1" data-max="16">${icon("Plus", 20)}Add a cup</button></div></div>`,
    css: `.num{display:flex;align-items:flex-end;gap:14px;margin-bottom:20px!important}.num>b{font:300 136px/.82 var(--text);letter-spacing:-.05em;margin-left:-6px}.num>span{font:600 20px/1.2 var(--text)}.num small{display:block;font:500 14px/1.4 var(--text);color:var(--soft)}
.tank{position:relative;flex:1!important;min-height:300px;border-radius:32px;overflow:hidden;background:var(--surface)}.tank i{position:absolute;left:0;right:0;bottom:0;height:var(--v,0%);background:var(--ice);border-top:3px solid var(--primary);transition:height .5s cubic-bezier(.2,.8,.2,1)}ol{position:absolute;inset:0;display:grid;grid-template-rows:repeat(8,1fr)}li{padding:6px 20px;border-top:1px solid var(--border);font:600 14px/1 var(--text);text-align:right}li:first-child{border-top:0}
.act{display:flex;gap:8px;padding:0 8px}.less{flex:none;width:64px;height:56px;border-radius:99px;background:var(--surface);display:grid;place-items:center}.act .btn{flex:1;margin:0}`,
  };
  S.weight = {
    tone: "grey",
    html: `<div class="top">${back("today", "X", "Close")}<a class="chip" href="#body-weight">${icon("TrendingDown", 18)}See trend</a></div><h1 class="t2">Log your weight</h1><p class="soft">Saturday, December 26</p>
<p class="num"><b data-text="l.w">172</b><span>lb</span></p>
<p class="lab hint">Slide the ruler and tap a number</p>
<div class="strip ruler">${Array.from({ length: 25 }, (_, i) => 169 + i).map((n) => `<button data-set="l.w=${n}" data-on="l.w=${n}" aria-label="${n} pounds"><i></i><i></i><i></i><i></i><i></i><b>${n}</b></button>`).join("")}</div>
<div class="fine"><button data-step="l.w" data-by="-0.2" data-from="172">${icon("Minus", 18)}0.2</button><button data-step="l.w" data-by="0.2" data-from="172">${icon("Plus", 18)}0.2</button></div>
<div class="foot"><a class="btn" href="#body-weight" data-toast="Weight saved">Save weight</a></div>`,
    css: `h1+p{margin-top:4px!important}.num{display:flex;justify-content:center;align-items:baseline;gap:8px;margin:auto 0 24px!important;padding-top:24px!important}.num b{font:300 120px/.9 var(--text);letter-spacing:-.055em;font-variant-numeric:lining-nums tabular-nums}.num span{font:500 20px/1 var(--text);color:var(--soft)}.hint{text-align:center;margin-bottom:8px!important}
.ruler{gap:0;background:var(--background);padding-top:16px!important;padding-bottom:8px!important}.ruler button{width:64px;display:grid;grid-template-columns:repeat(5,1fr);justify-items:center;align-items:start}.ruler i{width:2px;height:24px;background:var(--border)}.ruler i:nth-child(3){height:52px;background:var(--text-muted)}.ruler b{grid-column:1/6;margin-top:8px;padding:8px 0;width:56px;text-align:center;border-radius:99px;font:500 16px/1 var(--text)}.ruler [aria-pressed=true] i:nth-child(3){width:4px;height:64px;background:var(--primary)}.ruler [aria-pressed=true] i{margin-bottom:0}.ruler [aria-pressed=true] b{background:var(--primary);color:var(--on-primary)}
.fine{display:flex;justify-content:center;gap:8px;margin:16px 0 auto}.fine button{display:flex;align-items:center;gap:6px;min-height:48px;padding:0 20px;border-radius:99px;background:var(--background);font:600 16px/1 var(--text)}`,
  };

  /* ---------- your foods ---------- */
  const cata = [["egg-white", "Egg white"], ["cod-cooked", "Cod"], ["tempeh", "Tempeh"], ["edamame-cooked", "Edamame"], ["lentils-cooked", "Lentils"], ["chickpeas-cooked", "Chickpeas"], ["quinoa-cooked", "Quinoa"], ["sweet-potato-baked", "Sweet potato"], ["green-beans-cooked", "Green beans"], ["pork-tenderloin-roasted", "Pork loin"], ["pumpkin-seeds", "Pumpkin seeds"], ["corn-tortilla", "Corn tortilla"]];
  const shelf = (list) => list.map(([c, n]) => c === "chicken-breast-roasted"
    ? `<a href="#food-detail">${cut(c, "", "cutout")}<span>${n}</span>${icon("ChevronRight", 18)}</a>`
    : `<button data-toggle="l.un.${c}" data-on="!l.un.${c}" aria-label="${n}, favored">${cut(c, "", "cutout")}<span>${n}</span>${icon("Heart", 18)}</button>`).join("");
  S.foods = {
    html: `<div class="top">${back("today")}<a class="chip" href="#food-add">${icon("Plus", 18)}Add a food</a></div><h1 class="t1">Your foods</h1><p class="soft sm">Favored foods show up more. Tap a heart to change one.</p>
<div class="strip rail">${shelf([["chicken-breast-roasted", "Chicken"], ["egg-whole-large", "Eggs"], ["salmon-wild-sockeye-cooked", "Salmon"], ["greek-yogurt-plain-nonfat", "Greek yogurt"], ["tofu-firm", "Tofu"], ["turkey-breast-roasted", "Turkey"]])}</div>
<div class="strip rail">${shelf([["oatmeal-cooked", "Oatmeal"], ["white-rice-cooked", "Rice"], ["blueberries", "Blueberries"], ["spinach-cooked", "Spinach"], ["avocado", "Avocado"], ["banana", "Banana"]])}</div>
<div class="strip rail new">${cata.map(([c, n]) => `<button data-if="l.ad.${c}" data-toggle="l.un.${c}" data-on="!l.un.${c}" aria-label="${n}, favored">${cut(c, "", "cutout")}<span>${n}</span>${icon("Heart", 18)}</button>`).join("")}</div>
<p class="own" data-if="l.oname"><b data-text="l.oname">Your food</b> was added from its label.</p>
<div class="idx"><a href="#foods-avoid"><b>Avoid</b>${Array.from({ length: 64 }, (_, m) => { const ks = ["cashew", "blue", "eggplant", "tofu", "tuna", "pork"]; return `<em data-if="${ks.map((k, b) => `${m >> b & 1 ? "" : "!"}l.av.${k}`).join("&")}">${ks.filter((_, b) => m >> b & 1).length}</em>`; }).join("")}</a><a href="#food-rules"><b>Food rules</b><em>${icon("ArrowRight", 24)}</em></a><a href="#food-groups"><b>Food groups</b><em>${icon("ArrowRight", 24)}</em></a><a href="#tastes"><b>Cuisines</b><em>${icon("ArrowRight", 24)}</em></a><a href="#food-review"><b>To check</b><em data-if="l.rv!=done">3</em><em data-if="l.rv=done">0</em></a><a href="#open-world"><b>Try more</b><em>${icon("ArrowRight", 24)}</em></a></div>
<div class="foot">${nav("today")}</div>`,
    css: `.sm{margin:8px 0 8px!important}.rail{gap:0;margin-top:8px!important;border-bottom:6px solid var(--border)}.rail>*{position:relative;width:112px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px;padding-bottom:8px}.rail img{width:96px;height:80px}.rail span{font:600 14px/1.2 var(--text);text-align:center}.rail svg{position:absolute;right:6px;top:4px;color:var(--soft)}.rail button[aria-pressed=true] svg{color:var(--text-primary);fill:currentColor}.rail [aria-pressed=false] img{opacity:.35}
.new:not(:has(>:not([hidden]))){display:none}.own{margin-top:12px!important;padding:12px 16px!important;border-radius:12px;background:var(--surface);font:500 14px/1.3 var(--text)}
.idx{margin-top:20px}.idx a{display:flex;justify-content:space-between;align-items:center;min-height:56px;border-bottom:1px solid var(--border)}.idx b{font:600 28px/1.1 var(--text);letter-spacing:-.03em}.idx em{font:300 28px/1 var(--text)}`,
  };

  const avoided = [["cashew", "Cashews", "Allergy"], ["blue", "Blue cheese", "Upset my stomach"], ["eggplant", "Eggplant", "Do not like it"]];
  S["foods-avoid"] = {
    html: `<div class="top">${back("foods")}</div><h1 class="lab">Foods you avoid</h1>
<ul>${[...avoided, ["tofu", "Tofu", "Added just now"], ["tuna", "Tuna", "Added just now"], ["pork", "Pork", "Added just now"]].map(([k, n, why]) => `<li data-if="l.av.${k}"><s>${n}</s><span>${why}</span>${why === "Allergy" ? `<a class="chip" href="#food-rules">See the rule</a>` : `<button class="chip" data-set="l.av.${k}=;l.back=${n}" data-toast="${n} is back">Bring back</button>`}</li>`).join("")}</ul>
<p class="soft back" data-if="l.back">You can eat <b data-text="l.back">it</b> again. Your note is kept.</p>
<p class="t4 h">Avoid something else</p><div class="add"><a class="chip" data-if="!l.av.tofu" href="#food-impact" data-set="l.av.tofu=1">Avoid tofu</a><button class="chip" data-if="!l.av.tuna" data-set="l.av.tuna=1" data-toast="Tuna is off your plan">Avoid tuna</button><button class="chip" data-if="!l.av.pork" data-set="l.av.pork=1" data-toast="Pork is off your plan">Avoid pork</button></div>
<p class="lab never">These never show up in your plan.</p><div class="foot"></div>`,
    css: `ul{margin-top:8px!important}li{display:grid;grid-template-columns:1fr auto;align-items:center;gap:0 12px;padding:20px 0;border-bottom:1px solid var(--border)}s{grid-column:1/3;font:600 48px/1 var(--text);letter-spacing:-.045em;text-decoration-thickness:4px;overflow-wrap:anywhere}li span{margin-top:8px;font:500 14px/1.3 var(--text);color:var(--soft)}li .chip{margin-top:8px}.back{margin-top:16px!important}.back b{color:var(--fg)}.h{margin:28px 0 12px!important}.add{display:flex;flex-wrap:wrap;gap:8px}.never{margin-top:20px!important}`,
  };

  S["food-add"] = {
    html: `<div class="top">${back("foods", "X", "Close")}<a class="chip" href="#scan">${icon("ScanBarcode", 18)}Scan</a></div><h1 class="t2">Add a food</h1>
<label class="q">${icon("Search", 22)}<input data-filter="lcat" type="search" placeholder="Search the catalogue" aria-label="Search the catalogue"></label>
<div class="grid" data-list="lcat">${cata.map(([c, n]) => `<button data-k="${n}" data-toggle="l.ad.${c}" data-on="l.ad.${c}=1" aria-label="${n}">${cut(c, "", "cutout")}<span>${n}</span><i>${icon("Check", 16)}</i></button>`).join("")}</div>
<p class="soft none" data-none="lcat" hidden>Not in the catalogue. Type in its label below.</p>
<div class="foot"><div class="cap"><span>Not listed?<small>Use the package</small></span><a class="go" href="#food-label">Type a label</a></div><a class="btn soft" href="#foods">Save my picks</a></div>`,
    css: `.q{display:flex;align-items:center;gap:12px;margin-top:16px;border-bottom:3px solid var(--primary);padding-bottom:8px}.q input{flex:1;min-width:0;height:44px;border:0;background:none;font:600 20px/1 var(--text);color:inherit}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:16px}.grid button{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:space-between;gap:6px;min-height:120px;padding:12px 4px;border-radius:20px;background:var(--surface);min-width:0}.grid img{width:100%;height:68px}.grid span{font:600 14px/1.2 var(--text);text-align:center}.grid i{position:absolute;right:8px;top:8px;display:none;width:28px;height:28px;border-radius:99px;background:var(--primary);color:var(--on-primary);place-items:center}.grid [aria-pressed=true]{box-shadow:inset 0 0 0 3px var(--primary)}.grid [aria-pressed=true] i{display:grid}.none{padding:24px 0!important}`,
  };
  S["food-label"] = {
    tone: "grey",
    html: `<div class="top">${back("food-add")}<a class="chip" href="#photo-label">${icon("Camera", 18)}Read it</a></div><h1 class="lab">Type in a label</h1>
<div class="facts"><input class="nm" data-key="l.oname" placeholder="Food name" aria-label="Food name">
<label class="sv"><span>Serving size</span><input placeholder="0" inputmode="decimal" aria-label="Serving size in grams"><em>g</em></label>
<label class="cal"><span>Calories</span><input placeholder="0" inputmode="numeric" aria-label="Calories per serving"></label>
${[["Total fat", "g"], ["Saturated fat", "g", 1], ["Total carbs", "g"], ["Fiber", "g", 1], ["Sugars", "g", 1], ["Protein", "g"]].map(([n, u, sub]) => `<label class="ln${sub ? " sub" : ""}"><span>${n}</span><input placeholder="0" inputmode="decimal" aria-label="${n} in grams"><em>${u}</em></label>`).join("")}
<label class="ing"><span>Ingredients, for your food rules</span><textarea rows="3" aria-label="Ingredients" placeholder="Copy them as printed"></textarea></label></div>
<div class="foot"><a class="btn" data-if="l.oname" href="#foods" data-toast="Food saved">Save this food</a><p class="btn white" data-if="!l.oname">Name the food to save it</p></div>`,
    css: `.facts{margin-top:8px;padding:20px 16px;border-radius:12px;background:var(--background);border:2px solid var(--primary)}input,textarea{border:0;background:none;color:inherit;padding:0;min-width:0}input::placeholder,textarea::placeholder{color:var(--text-muted);opacity:1}.nm{width:100%;min-height:48px;font:600 28px/1.1 var(--text);letter-spacing:-.03em}label{display:flex;align-items:center;gap:6px;min-height:48px;border-top:1px solid var(--primary)}label span{flex:1;font:700 16px/1.2 var(--text)}label input{width:72px;height:46px;text-align:right;font:600 16px/1 var(--text)}em{font:500 14px/1 var(--text);width:12px}
.sv{border-top-width:1px}.cal{border-top:12px solid var(--primary);border-bottom:6px solid var(--primary);min-height:88px}.cal span{font-size:28px}.cal input{width:128px;height:64px;font:300 48px/1 var(--text)}.cal+label{border-top:0}.sub{padding-left:20px}.sub span{font-weight:400}.ing{display:block;border-top:12px solid var(--primary);padding-top:10px}.ing textarea{width:100%;min-height:64px;margin-top:6px;font:500 16px/1.4 var(--text);resize:none}`,
  };

  const groups = [["protein", "Protein", [["chicken-breast-roasted", "Chicken"], ["egg-whole-large", "Eggs"], ["salmon-wild-sockeye-cooked", "Salmon"], ["tofu-firm", "Tofu"]], 9, "Grill or bake"], ["carbs", "Grains and starch", [["white-rice-cooked", "Rice"], ["oatmeal-cooked", "Oats"], ["quinoa-cooked", "Quinoa"], ["sweet-potato-baked", "Sweet potato"]], 7, ""], ["plants", "Fruit and veg", [["broccoli-cooked", "Broccoli"], ["spinach-cooked", "Spinach"], ["blueberries", "Blueberries"], ["banana", "Banana"]], 11, ""], ["fats", "Fats", [["olive-oil", "Olive oil"], ["avocado", "Avocado"], ["almonds", "Almonds"], ["pumpkin-seeds", "Seeds"]], 4, "One small handful of nuts"]];
  S["food-groups"] = {
    html: `<div class="top">${back("foods")}</div><h1 class="t2">Food groups</h1>
<div class="chest">${groups.map(([k, n, items, count, note]) => `<section class="${k}"><button data-toggle="l.gr.${k}" data-on="l.gr.${k}=1"><b>${count}</b><span>${n}</span>${icon("ChevronDown", 24)}</button><div data-if="l.gr.${k}"><ul>${items.map(([c, t]) => `<li>${cut(c, "", "cutout")}${t}</li>`).join("")}<li class="rest">and ${count - 4} more</li></ul><input class="in" value="${note}" placeholder="Add a note for this group" aria-label="Note for ${n}"></div></section>`).join("")}</div><div class="foot"></div>`,
    css: `.chest{display:grid;gap:8px;margin-top:20px}section{border-radius:32px;background:var(--surface);padding:0 20px}section>button{display:grid;grid-template-columns:80px 1fr 24px;gap:8px;align-items:center;width:100%;min-height:116px}section>button b{font:300 64px/1 var(--text);letter-spacing:-.045em}section>button span{font:600 20px/1.2 var(--text);letter-spacing:-.02em}section>button[aria-pressed=true] svg{transform:rotate(180deg)}.plants{background:var(--ice)}ul{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}li{display:flex;flex-direction:column;align-items:center;gap:4px;font:500 12px/1.2 var(--text);text-align:center}li img{width:100%;height:56px}.rest{grid-column:1/5;margin:4px 0 8px;font-size:14px}.in{background:var(--background);margin-bottom:20px}`,
  };

  const sentence = `<span data-if="l.how=never">Never</span><span data-if="l.how=rarely">Rarely</span> plan <span data-text="l.what2">fried food</span> <span data-text="l.when">at any meal</span>.`;
  S["food-rules"] = {
    html: `<div class="top">${back("foods")}</div><h1 class="lab">Food rules</h1>
<ul>${[["shell", "No cashews, ever.", "Allergy. Always kept off the plan."], ["fried", "Keep fried food for weekends.", "Left out on weekdays"], ["caffeine", "No coffee after 2 PM.", "A tip only. The plan does not check it."]].map(([k, t, s]) => `<li data-on="l.rule.${k}=1"><p>${t}</p><div><small>${s}</small>${k === "shell" ? `<a class="link" href="#food-review">Check foods</a>` : `<button class="sw" role="switch" aria-label="${t}" data-toggle="l.rule.${k}" data-on="l.rule.${k}=1"></button>`}</div></li>`).join("")}
<li data-if="l.ruled" data-on="l.ruled=1"><p>${sentence}</p><div><small>Your rule, just added</small><button class="link" data-set="l.ruled=" data-toast="Rule removed">Remove</button></div></li></ul>
<div class="foot"><a class="btn" href="#food-rule-add">${icon("Plus", 20)}Add a rule</a></div>`,
    css: `ul{margin-top:4px!important}li{padding:24px 0 16px;border-bottom:3px solid var(--primary)}li p{font:600 36px/1.08 var(--text);letter-spacing:-.035em;text-wrap:balance}li:not([data-lit]) p{color:var(--text-muted)}li div{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:12px;min-height:44px}small{font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };
  const gap = (key, label, opts) => `<h2>${label}</h2><div class="opts">${opts.map(([v, l]) => `<button class="chip" data-set="${key}=${v}" data-on="${key}=${v}">${l}</button>`).join("")}</div>`;
  S["food-rule-add"] = {
    over: "food-rules",
    html: `<div class="hd"><h1 class="lab">Add a rule</h1><button class="ib" aria-label="Close" data-close>${icon("X", 22)}</button></div>
<p class="sen"><u><span data-if="l.how=never">Never</span><span data-if="l.how=rarely">Rarely</span></u> plan <u data-text="l.what2">fried food</u> <u data-text="l.when">at any meal</u>.</p>
${gap("l.how", "How often", [["never", "Never"], ["rarely", "Rarely"]])}${gap("l.what2", "What", [["fried food", "Fried food"], ["dairy", "Dairy"], ["pork", "Pork"], ["sweets", "Sweets"]])}${gap("l.when", "When", [["at any meal", "Any meal"], ["at breakfast", "Breakfast"], ["at dinner", "Dinner"]])}
<a class="btn" href="#food-rules" data-set="l.ruled=1" data-toast="Rule added">Save this rule</a>`,
    css: `.hd{display:flex;justify-content:space-between;align-items:center}.sen{margin:8px 0 8px!important;font:500 36px/1.3 var(--text);letter-spacing:-.035em}.sen u{font-weight:700;border-bottom:4px solid var(--yellow)}h2{margin:16px 0 8px!important;font:600 14px/1 var(--text)!important;color:var(--soft)}.opts{display:flex;flex-wrap:wrap;gap:8px}.btn{margin-top:24px}`,
  };

  const checks = [["1", "almonds", "Seasoned almonds", "The seasoning mix is not listed, so we can't be sure."], ["2", "tempeh", "Tempeh", "No ingredient list yet, so we can't be sure."], ["3", "whey-protein-powder", "Whey powder", "The flavor blend is not spelled out."]];
  S["food-review"] = {
    tone: "yel",
    html: `<div class="top">${back("foods", "X", "Close")}${checks.map(([n]) => `<span class="lab" data-if="l.rv=${n}">${n} of 3</span>`).join("")}</div><h1 class="t3">Check these foods</h1>
${checks.map(([n, c, name, why]) => `<div class="one" data-if="l.rv=${n}">${cut(c, "", "cutout")}<h2>${name}</h2><p>${why}</p></div>`).join("")}
<div class="one end" data-if="l.rv=done"><b>3</b><h2>All checked</h2><p>Your plan now uses your answers.</p></div>
<div class="foot">${checks.map(([n, , name]) => { const next = n === "3" ? "done" : +n + 1; return `<div class="two" data-if="l.rv=${n}"><button class="btn white" data-set="l.rv=${next}" data-toast="${name} is off your plan">Avoid it</button><button class="btn" data-set="l.rv=${next}" data-toast="${name} is allowed">Allow it</button></div>`; }).join("")}<a class="btn" data-if="l.rv=done" href="#foods">See your foods</a></div>`,
    css: `.one{margin:auto 0!important;text-align:center}.one img{width:100%;height:280px}h2{margin-top:24px!important;font:600 40px/1.05 var(--text);letter-spacing:-.035em}.one p{max-width:300px;margin:10px auto 0!important}.end b{display:block;font:300 200px/.9 var(--text);letter-spacing:-.05em}.two{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:0 8px}.two .btn{margin:0}`,
  };
  S["food-impact"] = {
    html: `<div class="top">${back("foods-avoid", "X", "Close")}</div><h1 class="t1">Meals this changes</h1><p class="soft sm">Tofu is off your plan now. One meal this week had it.</p>
<p class="t4 when">Monday dinner</p>
<div data-if="w.Mon=tofu" class="was">${photo("tofu", "Crispy tofu and rice")}<s>Crispy tofu and rice</s></div>
<p class="arrow" data-if="w.Mon=tofu">${icon("ArrowDown", 28)}</p>
<div class="now">${photo("turkey", "Turkey and roast vegetables")}<span><small data-if="w.Mon=tofu">We suggest</small><small data-if="w.Mon!=tofu">Swapped in</small><b>Turkey and roast vegetables</b><em>548 kcal, 51 g protein</em></span></div>
<div class="foot"><a class="btn" data-if="w.Mon=tofu" href="#week" data-set="w.Mon=turkeyd" data-toast="Monday dinner swapped">Swap Monday dinner</a><a class="btn" data-if="w.Mon!=tofu" href="#week">See your week</a><a class="btn soft" href="#foods-avoid" data-set="l.av.tofu=" data-if="w.Mon=tofu">Keep tofu after all</a></div>`,
    css: `.sm{margin:10px 0 24px!important}.when{margin-bottom:10px!important}.was{display:flex;align-items:center;gap:16px}.was img{width:88px;height:88px;border-radius:20px;object-fit:cover;opacity:.45}s{font:600 20px/1.2 var(--text);color:var(--soft)}.arrow{padding:8px 30px!important}.now{position:relative;flex:1!important;min-height:250px;border-radius:32px;overflow:hidden}.now img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.now>span{position:absolute;left:12px;right:12px;bottom:12px;padding:16px 20px;border-radius:20px;background:var(--background)}.now small,.now em{display:block;font:500 14px/1.3 var(--text);color:var(--text-muted)}.now b{display:block;margin:4px 0;font:600 20px/1.2 var(--text)}`,
  };

  S.tastes = {
    tone: "black",
    html: `<div class="top">${back("foods")}</div><h1 class="t3">Cuisines you like</h1><p class="soft sm">Tap the ones you want more of.</p>
<div class="cloud">${[["italian", "Italian", 5], ["thai", "Thai", 3], ["mexican", "Mexican", 4], ["indian", "Indian", 2], ["japanese", "Japanese", 5], ["greek", "Greek", 3], ["korean", "Korean", 1], ["french", "French", 1], ["american", "American", 4], ["lebanese", "Lebanese", 2], ["spanish", "Spanish", 3], ["vietnamese", "Vietnamese", 2], ["ethiopian", "Ethiopian", 1], ["caribbean", "Caribbean", 2]].map(([k, n, s]) => `<button class="s${s}" data-toggle="l.c.${k}" data-on="l.c.${k}=1">${n}</button>`).join("")}</div>
<p class="lab">This nudges your plan. It never rules food out.</p>
<div class="foot"><a class="go" href="#foods" data-toast="Tastes saved">Save tastes</a></div>`,
    css: `.sm{margin:6px 0 0!important}.cloud{display:flex;flex-wrap:wrap;align-items:center;align-content:center;column-gap:18px;row-gap:4px;margin:auto 0!important;padding:20px 0}.cloud button{min-height:52px;min-width:44px;color:var(--on-primary-muted);letter-spacing:-.04em;line-height:1}.cloud [aria-pressed=true]{color:var(--yellow);font-weight:700!important}.s1{font:400 20px var(--text)}.s2{font:400 28px var(--text)}.s3{font:500 36px var(--text)}.s4{font:400 48px var(--text)}.s5{font:500 56px var(--text)}.foot .go{margin:0 8px}`,
  };

  const untried = ["tempeh", "edamame-cooked", "cod-cooked", "lentils-cooked", "sweet-potato-baked", "pumpkin-seeds", "white-beans-cooked", "pork-tenderloin-roasted", "quinoa-cooked", "green-beans-cooked", "chickpeas-cooked", "corn-tortilla", "potato-baked-with-skin", "black-beans-cooked", "avocado-oil", "apple-with-skin"];
  S["open-world"] = {
    html: `<div class="top">${back("foods", "X", "Close")}</div><div class="crowd">${untried.map((c) => cut(c, "", "cutout")).join("")}</div>
<h1 class="t1" data-if="!l.open">Try more foods</h1><h1 class="t1" data-if="l.open">The food list is open</h1>
<p data-if="!l.open">Your plan can use foods you have not marked. Foods you like still come first. Foods you avoid stay out.</p>
<p data-if="l.open">New foods can show up from your next meal. Mark any you don't want.</p>
<div class="foot"><button class="btn" data-if="!l.open" data-set="l.open=1" data-toast="Food list opened">Turn on open food list</button><a class="btn soft" data-if="!l.open" href="#foods">Keep my list</a><a class="btn" data-if="l.open" href="#foods">See your foods</a><button class="btn soft" data-if="l.open" data-set="l.open=">Turn it off</button></div>`,
    css: `.crowd{display:grid;grid-template-columns:repeat(4,1fr);overflow:hidden;margin:-8px -16px 16px!important;row-gap:2px;border-bottom:6px solid var(--border);padding-bottom:8px}.crowd img{width:100%;height:80px}.crowd img:nth-child(8n+5),.crowd img:nth-child(8n+6),.crowd img:nth-child(8n+7),.crowd img:nth-child(8n+8){transform:translateX(16px)}h1~p{margin-top:12px!important;color:var(--soft)}button.btn{width:calc(100% - 16px)}`,
  };
  return S;
};
