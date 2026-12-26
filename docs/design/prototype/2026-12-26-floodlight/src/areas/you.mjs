// Dash and the two things it brings you: the weekly review and a new target. The rest of "you" is in you-body.mjs and you-account.mjs.
export const state = { "d.ask": "", "y.draft": "", "y.look": "pea", "y.qa": "", "y.prevDinner": "", "y.undone": "", "y.voice": "", "y.att": "", "y.prop": "" };
const LOOKS = [["pea", "Pea"], ["orange", "Orange"], ["radish", "Radish"], ["fennel", "Fennel"], ["asparagus", "Asparagus"], ["ice", "Ice"], ["ghost", "Ghost"], ["croissant", "Croissant"], ["burger", "Burger"], ["steak", "Steak"], ["mince", "Mince"]];
// Words that get the fixed health answer before anything else.
const MED = "medic|pill|dose|drug|doctor|pain|sick|diabet|pregnan|insulin|blood|dizzy|faint|ozempic|metformin|allergic";
export default ({ icon, img, ib, stage }) => {
  const S = {};
  const back = (to = "today", i = "ArrowLeft", l = "Back") => ib(to, i, l, "data-back");
  const look = (cls) => LOOKS.map(([k, l]) => `<span class="${cls}" data-if="y.look=${k}">${img(`dash/${k}.webp`, `Dash as ${l.toLowerCase()}`)}</span>`).join("");

  S.dash = {
    lead: "Dash, the chosen food character, large above one huge answer",
    html: `<div class="top">${back()}<div>${ib("dash-history", "History", "Past chats")}${ib("dash-look", "Shirt", "Choose a look")}</div></div>
<h1 class="sr">Dash</h1><a class="who" href="#dash-look" aria-label="Change how Dash looks">${look("face")}</a>
<div data-if="!d.ask" class="say"><p class="n1" data-text="kcalLeft">1,483</p><p class="t3">kcal left today. Ask me about food.</p>
<div class="ideas"><button class="chip" data-set="d.ask=What should I eat next?">What should I eat next?</button><a class="chip" href="#dash-action">Change tonight's dinner</a><a class="chip" href="#weekly-review">See my week</a><a class="chip" href="#body">Body</a><a class="chip" href="#account">Account</a></div></div>
<div data-if="d.ask" class="say"><p class="me" data-text="d.ask"></p>
<p class="t2" data-if="d.ask~${MED}">I can't answer health or medicine questions. Please ask your doctor or pharmacist. If it feels urgent, call emergency services.</p>
<div data-if="!d.ask~${MED}"><p class="t2">You have <span data-text="kcalLeft"></span> kcal and <span data-text="pLeft"></span> g of protein left.</p><p class="lab" data-if="!allEaten">Next up is <span data-text="nextName"></span>, <span data-text="nextKcal"></span> kcal.</p><p class="lab" data-if="allEaten">Every meal for today is eaten.</p>
<div class="ideas"><a class="chip" href="#meal" data-set="view=">See that meal</a><a class="chip" href="#dash-action">Change tonight's dinner</a></div></div>
<button class="link" data-set="d.ask=">Start over</button></div>
<div class="foot"><div class="bar2">${ib("dash-attach", "Plus", "Add to your question")}<input class="in" data-key="y.draft" aria-label="Ask Dash" placeholder="Ask Dash">${ib("dash-voice", "Mic", "Talk to Dash")}<button class="go" data-if="y.draft" data-set="d.ask=$y.draft;y.draft=" aria-label="Send">${icon("ArrowUp", 24)}</button></div></div>`,
    css: `.top>div:last-child{display:flex;gap:8px}.who{display:flex;justify-content:center;min-height:44px}.face img{height:min(200px,26vh);width:auto;max-width:100%;object-fit:contain;filter:drop-shadow(0 18px 26px rgb(0 0 0/.6))}
.say{margin-top:12px!important;text-align:center}.say .n1{color:var(--fg)}.say .t3{margin-bottom:16px}.say .t2{margin:12px 0 10px}.me{display:inline-block;background:var(--raised);border-radius:var(--r-lg);padding:12px 16px;font:500 16px/1.35 var(--text)}.ideas{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:14px}.ideas .chip{white-space:normal}
.bar2{display:flex;gap:8px;align-items:center}.bar2 .in{flex:1;min-width:0;border-radius:999px}.go{flex:none;width:56px;height:56px;border-radius:999px;background:var(--primary);color:var(--on-primary);display:grid;place-items:center}`,
  };

  S["dash-overlay"] = {
    over: "today", lead: "Three short questions set as large words you can tap",
    html: `<div class="top"><h2 class="t3">Ask from here</h2>${ib("", "X", "Close", "data-close")}</div>
<div data-if="!d.ask" class="big"><button data-set="d.ask=What is left today?">What's left?</button><button data-set="d.ask=What should I eat next?">What's next?</button><button data-set="d.ask=How much protein do I need?">Protein?</button></div>
<div data-if="d.ask" class="ans"><p class="lab" data-text="d.ask"></p>
<p class="t3" data-if="d.ask~${MED}">I can't answer health or medicine questions. Please ask your doctor or pharmacist.</p>
<p class="t2" data-if="!d.ask~${MED}"><span data-text="kcalLeft"></span> kcal and <span data-text="pLeft"></span> g protein left today.</p>
<button class="link" data-set="d.ask=">Ask something else</button></div>
<a class="btn" href="#dash">Open the full chat</a>`,
    css: `.big{display:flex;flex-direction:column;align-items:flex-start;margin-bottom:12px!important}.big button{min-height:56px;font:800 40px/1 var(--display);font-stretch:58%;text-transform:uppercase;text-align:left}.ans{margin-bottom:16px!important}.ans .t2,.ans .t3{margin:8px 0}`,
  };

  S["dash-ask"] = {
    over: "meal", lead: "The meal in view as one wide calorie figure with questions under it",
    html: `<div class="top"><h2 class="t3">Ask about this meal</h2>${ib("", "X", "Close", "data-close")}</div>
<p class="what"><b class="n2" data-text="v.kcal">613</b><span>kcal in<br><strong data-text="v.name">Chicken rice bowl</strong></span></p>
<div class="qs"><button class="chip" data-set="y.qa=protein" data-on="y.qa=protein">Enough protein?</button><button class="chip" data-set="y.qa=swap" data-on="y.qa=swap">What can I swap?</button><button class="chip" data-set="y.qa=later" data-on="y.qa=later">Eat it later?</button></div>
<p class="a" data-if="y.qa=protein">This meal has <b data-text="v.p"></b> g of protein. Your day's goal is <b data-text="pTarget"></b> g.</p>
<div class="a" data-if="y.qa=swap">
<p data-if="ok.tofu & v!=tofu">Crispy tofu and rice: <b data-delta="tofu"></b>, 27 g protein.</p>
<p data-if="ok.fish & v!=fish">White fish and spinach: <b data-delta="fish"></b>, 46 g protein.</p>
<p data-if="!ok.tofu & !ok.fish">None of my swaps fit your food rules. Try the recipes.</p>
<a class="link" href="#recipes">See recipes</a></div>
<p class="a" data-if="y.qa=later">Yes. <a class="link" href="#meal-time">Change the time</a></p>`,
    css: `.what{display:flex;align-items:flex-end;gap:14px;margin-bottom:16px!important}.what span{font:500 14px/1.4 var(--text);color:var(--soft)}.what strong{color:var(--fg);font-size:16px}.qs{display:flex;flex-wrap:wrap;gap:8px}.a{margin-top:18px!important;font:500 20px/1.4 var(--text)}.a b{font-weight:700}`,
  };

  S["dash-look"] = {
    lead: "The chosen character huge over a shelf of the other ten",
    html: `<div class="top">${back("dash")}<span class="lab">Just for looks</span></div><h1 class="t1">Choose a look</h1>
<div class="hero">${look("h")}</div>
<p class="name">${LOOKS.map(([k, l]) => `<b class="n3" data-if="y.look=${k}">${l}</b>`).join("")}</p>
<div class="shelf">${LOOKS.map(([k, l]) => `<button data-set="y.look=${k}" data-on="y.look=${k}" aria-label="${l}">${img(`dash/${k}.webp`)}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#dash" data-back>Use this look</a></div>`,
    css: `.hero{display:flex;justify-content:center;margin-top:12px!important}.hero img{height:min(240px,30vh);width:auto;max-width:100%;object-fit:contain;filter:drop-shadow(0 22px 30px rgb(0 0 0/.65))}.name{text-align:center;margin:12px 0!important}
.shelf{display:flex;flex-wrap:wrap;justify-content:center;gap:8px}.shelf button{width:64px;height:64px;border-radius:var(--r-md);background:var(--surface);display:grid;place-items:center}.shelf img{width:50px;height:50px;object-fit:contain}.shelf button[aria-pressed=true]{background:var(--raised);box-shadow:inset 0 0 0 2px var(--fg)}`,
  };

  const LEMON = "lemon-chicken-rice-broccoli", TOFU = "tofu-broccoli-rice-bowls";
  S["dash-action"] = {
    lead: "Tonight's dinner and the new one as two stacked photos to compare",
    html: `<div class="top">${back("dash", "X", "Close")}<span class="lab">Dash suggests</span></div><h1 class="t2">Change tonight's dinner?</h1>
<p class="lab" data-if="ate.dinner">Dinner is already eaten, so there is nothing to change.</p>
<div class="half"><span data-vis="dinner"></span><p><span>Now</span><b data-text="dinner.name"></b><em><span data-text="dinner.kcal"></span> kcal, <span data-text="dinner.p"></span> g protein</em></p></div>
<div class="half" data-if="!ate.dinner & ok.${LEMON} & dinner!=${LEMON}">${img("food-art/chicken-breast-roasted.webp", "", "c")}<p><span>New</span><b>Lemon chicken, rice and broccoli</b><em>586 kcal, 55 g protein</em></p></div>
<div class="half" data-if="!ate.dinner & !ok.${LEMON} & ok.${TOFU} & dinner!=${TOFU}">${img("food-art/tofu-firm.webp", "", "c")}<p><span>New</span><b>Tofu and broccoli rice bowls</b><em>561 kcal, 34 g protein</em></p></div>
<p class="lab" data-if="!ate.dinner & !ok.${LEMON} & !ok.${TOFU}">I have no other dinner that fits your food rules. Keep tonight's dinner.</p>
<p class="lab" data-if="!ate.dinner & dinner=${LEMON}">Lemon chicken is already tonight's dinner.</p>
<div class="foot"><a class="btn" href="#dash-done" data-if="!ate.dinner & ok.${LEMON} & dinner!=${LEMON}" data-set="y.prevDinner=$dinner;dinner=${LEMON};add.lemon=1;y.undone=">Change dinner</a>
<a class="btn" href="#dash-done" data-if="!ate.dinner & !ok.${LEMON} & ok.${TOFU} & dinner!=${TOFU}" data-set="y.prevDinner=$dinner;dinner=${TOFU};y.undone=">Change dinner</a>
<a class="btn quiet" href="#dash" data-back>Keep what I have</a></div>`,
    css: `h1{margin-bottom:12px!important}.half{position:relative;height:min(180px,24vh);border-radius:var(--r-lg);overflow:hidden;background:var(--surface);margin-top:8px!important}.half>span[data-vis],.half .vis{position:absolute;inset:0}.half .c{position:absolute;right:8px;top:8px;height:90%;width:55%;object-fit:contain}
.half p{position:absolute;inset:auto 0 0;padding:28px 14px 12px;background:linear-gradient(transparent,rgb(10 10 11/.92) 45%);display:flex;flex-direction:column}.half p span{font:700 12px/1.4 var(--text);color:var(--text-muted)}.half b{font:700 20px/1.15 var(--display);font-stretch:80%}.half em{font:500 14px/1.4 var(--text)}`,
  };

  S["dash-done"] = {
    tone: "lit", lead: "One huge word on white with the new dinner and Undo",
    html: `<div class="top">${back("dash", "X", "Close")}</div>
<div data-if="y.prevDinner & !y.undone"><h1 class="n1">Done</h1><p class="t2">Tonight is <span data-text="dinner.name"></span>.</p><p class="lab"><span data-text="dinner.kcal"></span> kcal, <span data-text="dinner.p"></span> g protein</p><p class="lab" data-if="dinner=${LEMON}">Lemons are on your shop list.</p></div>
<div data-if="y.undone"><h1 class="n1">Undone</h1><p class="t2">Tonight is <span data-text="dinner.name"></span> again.</p></div>
<div data-if="!y.prevDinner & !y.undone"><h1 class="t1">Nothing changed yet</h1><a class="link" href="#dash-action">See the suggestion</a></div>
<div class="foot"><button class="btn alt" data-if="y.prevDinner & !y.undone" data-set="dinner=$y.prevDinner;add.lemon=;y.undone=1;y.prevDinner=">${icon("Undo2", 20)}Undo</button><a class="btn" href="#today">Back to Today</a></div>`,
    css: `h1{margin:24px 0 16px!important}.t2{margin-bottom:10px!important}`,
  };

  const chats = [["Today", [["How much protein is left?", "dash"], ["Is rice okay at dinner?", "dash"]]], ["This week", [["What can I cook with eggs?", "recipes"], ["Show my week", "weekly-review"]]], ["Earlier", [["Why did my target change?", "target-proposal"]]]];
  S["dash-history"] = {
    lead: "Past questions under big day words, searchable",
    html: `<div class="top">${back("dash")}<span class="lab">Your questions</span></div><h1 class="t1">Past chats</h1>
<input class="in" type="search" data-filter="chats" aria-label="Search past chats" placeholder="Search">
<div data-list="chats">${chats.flatMap(([day, qs]) => qs.map(([q, to], i) => `<div class="c" data-k="${day.toLowerCase()} ${q.toLowerCase()}">${i ? "" : `<h2>${day}</h2>`}<a href="#${to}" ${to === "dash" ? `data-set="d.ask=${q}"` : ""}>${q}</a></div>`)).join("")}</div>
<p class="lab" data-none="chats" hidden>No chats match. Try another word.</p>`,
    css: `.in{margin:14px 0!important}.c h2{font:800 56px/1 var(--display);font-stretch:52%;text-transform:uppercase;color:var(--soft);margin:18px 0 6px!important}.c a{display:flex;align-items:center;min-height:52px;font:600 20px/1.3 var(--text)}`,
  };

  S["dash-voice"] = {
    lead: "One very large round microphone button in the middle",
    html: `<div class="top">${back("dash", "X", "Close")}</div><h1 class="t1">Talk to Dash</h1>
<p class="lab" data-if="!y.voice">Tap, then say your question.</p><p class="lab" data-if="y.voice=on">Listening. Tap again when done.</p><p class="lab" data-if="y.voice=heard">I heard:</p>
<div class="mid"><button class="mic" data-if="!y.voice" data-set="y.voice=on" aria-label="Start talking">${icon("Mic", 72)}</button><button class="mic on" data-if="y.voice=on" data-set="y.voice=heard" aria-label="Stop talking">${icon("Square", 56)}</button>
<p class="t2" data-if="y.voice=heard">"What should I eat for dinner?"</p></div>
<div class="foot" data-if="y.voice=heard"><a class="btn" href="#dash" data-set="d.ask=What should I eat for dinner?;y.voice=">Send it</a><button class="btn quiet" data-set="y.voice=">Try again</button></div>`,
    css: `h1,.lab{text-align:center}.lab{margin-top:10px!important}.mid{margin:auto 0!important;display:flex;justify-content:center;text-align:center;padding:24px 0}.mic{width:200px;height:200px;border-radius:999px;background:var(--primary);color:var(--on-primary);display:grid;place-items:center}.mic.on{background:var(--fg);color:var(--bg)}`,
  };

  S["dash-attach"] = {
    over: "dash", lead: "Four large square choices, then what it found",
    html: `<div class="top"><h2 class="t3">Add to your question</h2>${ib("", "X", "Close", "data-close")}</div>
<div class="quad">${[["photo", "Camera", "Photo"], ["code", "ScanBarcode", "Barcode"], ["label", "FileText", "Food label"], ["weigh", "Scale", "Weigh-in"]].map(([k, i, l]) => `<button data-set="y.att=${k}" data-on="y.att=${k}">${icon(i, 32)}${l}</button>`).join("")}</div>
<p class="found" data-if="y.att=photo">Sample photo: looks like a chicken rice bowl, about 613 kcal and 52 g protein.</p>
<p class="found" data-if="y.att=code">Sample scan: plain nonfat Greek yogurt, 1 cup, about 130 kcal and 23 g protein.</p>
<p class="found" data-if="y.att=label">Sample label: 180 kcal, 12 g protein, 20 g carbs, 6 g fat.</p>
<p class="found" data-if="y.att=weigh">Sample weigh-in: 169.8 lb.</p>
<button class="btn" data-close data-if="y.att=photo" data-set="d.ask=About the photo of a chicken rice bowl;y.att=">Ask about this</button>
<button class="btn" data-close data-if="y.att=code" data-set="d.ask=About the yogurt I scanned;y.att=">Ask about this</button>
<button class="btn" data-close data-if="y.att=label" data-set="d.ask=About the food label I shared;y.att=">Ask about this</button>
<a class="btn" href="#weight" data-if="y.att=weigh" data-set="y.att=">Log this weight</a>`,
    css: `.quad{display:grid;grid-template-columns:1fr 1fr;gap:8px}.quad button{aspect-ratio:1.5;border-radius:var(--r-lg);background:var(--raised);display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;padding:16px;font:700 16px/1.2 var(--text)}.quad button[aria-pressed=true]{background:var(--fg);color:var(--bg)}.found{margin:14px 0!important;font:500 16px/1.45 var(--text)}`,
  };

  S["weekly-review"] = {
    tone: "lit", lead: "Meals eaten this week as a giant count over seven day columns",
    html: `<div class="top">${back()}<span class="lab">Dec 20 to 26</span></div><h1 class="t2">Your week</h1>
<p class="count"><b class="n0">29</b><span>of 35 meals eaten</span></p>
<div class="days" role="img" aria-label="Meals eaten: Sunday 5, Monday 4, Tuesday 5, Wednesday 4, Thursday 4, Friday 5, today 2 so far">${[["S", 5], ["M", 4], ["T", 5], ["W", 4], ["T", 4], ["F", 5], ["S", 2]].map(([d, n]) => `<p><span>${n}</span><i style="--v:${n * 20}%"></i><em>${d}</em></p>`).join("")}</div>
<div class="avg"><p><b class="n3">2,240</b> kcal a day, on average</p><p><b class="n3">138</b> g protein a day. Goal: <span data-text="pTarget"></span> g</p></div>
<p class="t3">One thing for next week: eat all five meals on two more days.</p>
<div class="foot"><a class="btn" href="#trends">See your trends</a></div>`,
    css: `.count{display:flex;flex-direction:column;margin-top:14px!important}.count span{font:600 20px/1.3 var(--text);margin-top:8px}.days{display:grid;grid-template-columns:repeat(7,1fr);gap:6px;margin:18px 0!important}.days p{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:130px;gap:6px;font:600 14px/1 var(--text)}.days i{display:block;width:100%;height:var(--v);background:var(--fg);border-radius:4px}.days em{font-style:normal;color:var(--soft);font-size:12px}
.avg p{display:flex;align-items:baseline;gap:10px;font:500 14px/1.3 var(--text);padding:12px 0;border-top:1px solid var(--border)}.avg b{min-width:88px}.t3{margin:16px 0!important}`,
  };

  S["target-proposal"] = {
    lead: "The new calorie number towering over the old one, crossed out",
    html: `<div class="top">${back()}<span class="lab">Offered Dec 26</span></div><h1 class="t2">A new target</h1>
<div data-if="!y.prop"><p class="old"><s data-calc="goal.kcal"></s> now</p><p class="new"><b class="n1" data-calc="goal.kcal + 60"></b><span>kcal a day</span></p>
<dl><div><dt>Protein</dt><dd><span data-calc="goal.p"></span> g <em>same</em></dd></div><div><dt>Carbs</dt><dd><span data-calc="goal.c"></span> to <b data-calc="goal.c + 15"></b> g</dd></div><div><dt>Fat</dt><dd><span data-calc="goal.f"></span> g <em>same</em></dd></div></dl>
<p class="why">Your last two weeks of food and weigh-ins point a little higher. You decide.</p><a class="link" href="#burn">How we estimate what you burn</a></div>
<div data-if="y.prop=yes" class="end"><p class="new"><b class="n1" data-calc="goal.kcal"></b><span>kcal a day, starting today</span></p><a class="link" href="#targets">See your targets</a></div>
<div data-if="y.prop=no" class="end"><p class="new"><b class="n1" data-calc="goal.kcal"></b><span>kcal a day, unchanged</span></p><button class="link" data-set="y.prop=">Look at the offer again</button></div>
<div class="foot"><button class="btn" data-if="!y.prop" data-set="goal.c#=15;goal.kcal#=60;y.prop=yes">Use the new target</button><button class="btn quiet" data-if="!y.prop" data-set="y.prop=no">Keep mine</button><a class="btn" data-if="y.prop" href="#today">Back to Today</a></div>`,
    css: `.old{margin-top:18px!important;font:500 16px/1 var(--text);color:var(--soft)}.old s{font:700 40px/1 var(--display);font-stretch:60%;margin-right:8px}.new{display:flex;flex-direction:column;gap:8px;margin:10px 0 16px!important}.new .n1{color:var(--fg)}.new span{font:600 16px/1.3 var(--text)}
dl div{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid var(--border);font:500 16px/1.3 var(--text)}dd{margin:0}dd b{font-weight:700}dd em{font-style:normal;color:var(--soft)}.why{margin:14px 0 4px!important}.end .link{margin-top:8px}`,
  };
  return S;
};
