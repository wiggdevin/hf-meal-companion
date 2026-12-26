// Dash, body data, targets, account and privacy. Every number here is invented sample data.
// Company names are the app's own list (components/settings/ProcessorsSection.tsx).
export const state = {
  "y.look": "pea",
  "y.kcal": "2195", "y.p": "150", "y.c": "230", "y.f": "75",
  "y.pp": "27", "y.pc": "42", "y.pf": "31", "y.mode": "g",
  "y.bed": "1100", "y.wake": "700", "y.ex": "walk", "y.effort": "easy", "y.min": "30",
  "y.auto": "1", "y.remind": "1", "y.shift": "0", "y.feed": "a", "y.oura": "1", "y.screen": "1",
  "y.meals": "5", "y.sex": "none", "y.goal": "hold",
};

export default ({ icon, img, photo, cut, vis, ib }) => {
  const S = {};
  const back = (to, extra = "") => ib(to, "ArrowLeft", "Back", `data-back ${extra}`);
  const looks = [["pea", "Pea"], ["orange", "Orange"], ["radish", "Radish"], ["fennel", "Fennel"], ["asparagus", "Asparagus"], ["ice", "Ice"], ["ghost", "Ghost"], ["croissant", "Croissant"], ["burger", "Burger"], ["steak", "Steak"], ["mince", "Mince"]];
  const face = (cls) => `<span class="${cls}">${looks.map(([k, n]) => img(`dash/${k}.webp`, n).replace("<img", `<img data-if="y.look=${k}"`)).join("")}</span>`;
  const answer = `<p>You have <b data-text="kcalLeft"></b> kcal and <b data-text="pLeft"></b> g of protein left today. Next up is <b data-text="nextName" data-or="nothing else"></b>.</p>`;

  /* ───────── Dash ───────── */
  const att = [
    ["photo", "Your photo", `${photo("rice-bowl", "A chicken rice bowl")}<p>This looks like a chicken rice bowl, about <b>613 kcal</b> and <b>52 g</b> protein. Check it before you log it.</p>`],
    ["code", "Barcode", `${cut("greek-yogurt-plain-nonfat", "Greek yogurt", "cutout")}<p>Plain nonfat Greek yogurt. One cup is about <b>130 kcal</b> and <b>23 g</b> protein.</p>`],
    ["label", "Label", `<p>I read the label: <b>180 kcal</b>, <b>12 g</b> protein, <b>20 g</b> carbs, <b>6 g</b> fat. Check the numbers against the pack.</p>`],
    ["weigh", "Weigh in", `<p>Saved <b>169.8 lb</b> for today. Your weekly average is what I watch, not one day.</p>`],
  ];
  S.dash = {
    html: `<div class="top">${back("today")}<a class="who" href="#dash-look" aria-label="Change how Dash looks">${face("pf")}<h1 class="t4">Dash</h1></a><span class="hb">${ib("dash-history", "History", "Past chats")}${ib("dash-overlay", "Minimize2", "Shrink to a small chat")}</span></div>
<div class="talk">
<div class="old" data-if="!y.sent & !y.att">
<p class="me">How much is left for today?</p>
<div class="left"><span><b data-text="kcalLeft"></b>kcal left</span><span><b data-text="pLeft"></b>g protein</span><span><b data-text="cLeft"></b>g carbs</span></div>
<p class="me">What can I eat after a run?</p>
<figure class="pic">${photo("yogurt-fruit", "Yogurt with fruit")}<figcaption><b>Yogurt and fruit</b><span>278 kcal, 22 g protein</span></figcaption></figure>
<p>This gives you protein and quick carbs, and it takes two minutes.</p>
</div>
<a class="chip earlier" data-if="y.sent" href="#dash-history">Earlier chats</a>
${att.map(([k, label, body]) => `<div class="got" data-if="y.att=${k}"><small>${label}</small>${body}<button class="link" data-set="y.att=">Remove it</button></div>`).join("")}
<p class="me" data-if="y.sent & y.q" data-text="y.q"></p>
<div class="rep" data-if="y.sent & y.q">${face("sm")}<div>${answer}<span data-vis="nextDish" class="vis"></span></div></div>
</div>
<div class="foot"><div class="strip"><a class="chip" href="#dash-action">Change my dinner</a><a class="chip" href="#weekly-review">Review my week</a><a class="chip" href="#dash-ask">Ask about lunch</a><a class="chip" href="#body">Show my sleep</a><a class="chip" href="#account">Open settings</a></div>
<div class="ask"><a class="ib" href="#dash-attach" aria-label="Add to your question">${icon("Plus", 22)}</a>
<input data-if="!y.sent" data-key="y.q" aria-label="Ask Dash" placeholder="Ask anything">
<button class="nx" data-if="y.sent" data-set="y.sent=;y.q=">Ask another question</button>
<a class="mic" data-if="!y.q" href="#dash-voice" aria-label="Talk to Dash">${icon("Mic", 22)}</a>
<a class="mic" data-if="y.sent & y.q" href="#dash-voice" aria-label="Talk to Dash">${icon("Mic", 22)}</a>
<button class="mic" data-if="y.q & !y.sent" data-set="y.sent=1" aria-label="Send">${icon("ArrowUp", 22)}</button></div></div>`,
    css: `.who{display:flex;align-items:center;gap:8px;min-height:44px;margin-right:auto}.pf{width:44px;height:44px;border-radius:99px;background:var(--surface);overflow:hidden}.pf img{width:100%;height:100%;object-fit:contain;padding:3px}.hb{display:flex;gap:8px}
.talk{display:grid;gap:14px;padding-bottom:8px}.left{display:flex;justify-content:space-between;gap:8px;padding:16px 20px;border-radius:32px;background:var(--surface);font:500 14px/1.3 var(--text);color:var(--soft)}.left b{display:block;font:300 40px/1 var(--text);letter-spacing:-.04em;color:var(--fg)}.talk p{font:400 16px/1.5 var(--text)}.me{justify-self:end;max-width:82%;padding:12px 18px;border-radius:20px 20px 4px 20px;background:var(--primary);color:var(--on-primary);overflow-wrap:anywhere}
.pic{position:relative;border-radius:32px;overflow:hidden}.pic>img{width:100%;height:232px;object-fit:cover}.pic figcaption{position:absolute;left:12px;bottom:12px;background:var(--background);border-radius:20px;padding:10px 16px}.pic b{display:block;font:600 16px/1.25 var(--text)}.pic span{font:500 14px/1.3 var(--text);color:var(--text-muted)}
.old{display:grid;gap:14px}.earlier{justify-self:center;background:var(--surface)}.got{border-radius:20px;background:var(--surface);padding:14px 16px 4px;display:grid;gap:8px}.got small{font:600 14px/1 var(--text);color:var(--soft)}.got>img{width:100%;height:150px;object-fit:cover;border-radius:12px}.got>img.cutout{object-fit:contain;height:110px}.got .link{justify-self:start}
.rep{display:grid;grid-template-columns:40px 1fr;gap:12px}.sm{width:40px;height:40px}.sm img{width:100%;height:100%;object-fit:contain}.rep .vis{height:120px;border-radius:20px;margin-top:12px}
.ask{display:flex;align-items:center;gap:8px;margin:8px 8px 0!important;padding:6px;border-radius:99px;background:var(--surface)}.ask .ib{background:var(--background)}.ask input{flex:1;min-width:0;height:48px;border:0;background:none;font:500 16px/1.2 var(--text);color:inherit;outline:0}.ask input::placeholder{color:var(--text-muted);opacity:1}.nx{flex:1;min-height:48px;text-align:left;font:600 16px/1.2 var(--text)}.mic{flex:none;width:48px;height:48px;border-radius:99px;background:var(--capsule);color:var(--on-primary)!important;display:grid;place-items:center}.foot .strip{margin:0 -8px!important;padding:0 16px!important}`,
  };

  S["dash-overlay"] = {
    over: "today",
    html: `<div class="hd">${face("pf")}<h1 class="t3">Ask from here</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
<p class="say">You are on Today. Ask and keep your place.</p>
<div class="qs"><button data-set="y.oq=How much protein is left?;y.os=1">How much protein is left?</button><button data-set="y.oq=What is next to eat?;y.os=1">What is next to eat?</button></div>
<p class="me" data-if="y.os & y.oq" data-text="y.oq"></p><div class="an" data-if="y.os & y.oq">${answer}</div>
<div class="ln"><input data-key="y.oq" aria-label="Your question" placeholder="Type a question"><button data-set="y.os=1" aria-label="Send">${icon("ArrowUp", 22)}</button></div>
<a class="link" href="#dash">Open the full chat</a>`,
    css: `.hd{display:flex;align-items:center;gap:12px}.hd h1{flex:1}.pf{width:44px;height:44px}.pf img{width:100%;height:100%;object-fit:contain}.say{margin:10px 0!important;color:var(--soft)}.qs{display:grid;grid-template-columns:1fr 1fr;gap:8px}.qs button{min-height:84px;border-radius:20px;background:var(--surface);padding:14px;text-align:left;align-content:end;font:600 16px/1.25 var(--text)}
.me{margin:14px 0 0 auto!important;width:fit-content;max-width:85%;padding:10px 16px;border-radius:20px 20px 4px 20px;background:var(--primary);color:var(--on-primary);overflow-wrap:anywhere}.an{margin-top:10px}.ln{display:flex;gap:8px;margin-top:16px;border-bottom:3px solid var(--primary);padding-bottom:6px}.ln input{flex:1;min-width:0;height:48px;border:0;background:none;font:600 20px/1.2 var(--text);color:inherit;outline:0}.ln input::placeholder{color:var(--text-muted);opacity:1}.ln button{width:48px;height:48px;border-radius:99px;background:var(--capsule);color:var(--on-primary);display:grid;place-items:center}.link{margin-top:6px}`,
  };

  const askQ = [["1", "Is this enough protein?", "Yes for one meal. It has 52 g, about a third of your 150 g day."], ["2", "What can I swap?", "Tofu and rice is 85 kcal lighter, with 25 g less protein."], ["3", "Can I eat it later?", "Sure. Move it in your day and your snacks stay where they are."]];
  S["dash-ask"] = {
    over: "meal",
    html: `<div class="pin">${photo("rice-bowl", "Chicken rice bowl")}<span><small>Asking about lunch</small><b>Chicken rice bowl</b><small>613 kcal</small></span><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
<h1 class="lab">Ask Dash about this</h1>
<ul>${askQ.map(([k, q, a]) => `<li><button data-set="y.a=${k}" data-on="y.a=${k}">${q}</button><p data-if="y.a=${k}">${a}</p></li>`).join("")}</ul>
<a class="btn" href="#dash" data-set="y.q=Tell me about my chicken rice bowl;y.sent=1">Ask something else</a>`,
    css: `.pin{display:grid;grid-template-columns:88px 1fr 44px;gap:14px;align-items:center;padding:10px;border-radius:32px;background:var(--surface)}.pin>img{width:88px;height:88px;border-radius:22px;object-fit:cover}.pin small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}.pin b{display:block;font:600 20px/1.2 var(--text)}.pin .ib{background:var(--background)}h1{margin:20px 0 4px!important}
li{border-bottom:1px solid var(--border)}li button{width:100%;min-height:68px;text-align:left;font:600 28px/1.12 var(--text);letter-spacing:-.03em;padding:14px 0}li p{margin:0 0 16px!important;padding:14px 16px;border-radius:20px;background:var(--surface)}.btn{margin-top:20px}`,
  };

  S["dash-look"] = {
    tone: "grey",
    html: `<div class="top">${back("dash")}<h1 class="t3">Choose a look</h1><a class="ib" href="#account" aria-label="Settings">${icon("Settings", 22)}</a></div>
${face("big")}
<p class="nm">${looks.map(([k, n]) => `<b data-if="y.look=${k}">${n}</b>`).join("")}</p><p class="soft sub">Your companion answers in chat. Only the look changes.</p>
<div class="grid">${looks.map(([k, n]) => `<button data-set="y.look=${k}" data-on="y.look=${k}" aria-label="${n}">${img(`dash/${k}.webp`, "")}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#dash" data-back>Use this look</a></div>`,
    css: `.big{display:grid;height:250px;margin-top:-8px}.big img{width:100%;height:250px;object-fit:contain;filter:drop-shadow(0 18px 14px rgb(11 11 12/.18))}.nm{text-align:center;font:600 40px/1.05 var(--text);letter-spacing:-.035em;margin-top:6px!important}.sub{text-align:center;margin:4px 0 16px!important}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.grid button{aspect-ratio:1;border-radius:20px;background:var(--background);display:grid;place-items:center;padding:6px;border:3px solid transparent}.grid img{width:100%;height:100%;min-height:0;object-fit:contain}.grid [aria-pressed=true]{border-color:var(--primary)}`,
  };

  const NEW = "lemon-chicken-rice-broccoli";
  S["dash-action"] = {
    html: `<div class="top">${back("dash")}<span class="lab">Nothing changes until you say</span></div>
<h1 class="t1">Swap tonight's dinner?</h1>
<p class="why">You still have a lot of protein to reach. This dinner adds 11 g more.</p>
<div class="was">${vis("shrimp")}<span><small>Now</small><s>Shrimp skewers and rice</s><small>564 kcal</small></span></div>
<div class="to">${vis("lemon-chicken-rice-broccoli")}<p><small>New</small><b>Lemon chicken, rice and broccoli</b><span>586 kcal</span></p></div>
<dl><div><dt>Calories</dt><dd>+22</dd></div><div><dt>Protein</dt><dd>+11 g</dd></div><div><dt>Carbs</dt><dd>+14 g</dd></div><div><dt>Fat</dt><dd>−9 g</dd></div></dl>
<div class="foot"><a class="btn" href="#dash-done" data-set="dinner=lemon-chicken-rice-broccoli;y.undone=">Change dinner</a><a class="btn soft" href="#dash" data-back>Keep the shrimp</a></div>`,
    css: `.why{margin:12px 0 18px!important;color:var(--soft)}.was{display:grid;grid-template-columns:72px 1fr;gap:14px;align-items:center}.was .vis{height:72px;border-radius:20px;opacity:.55}.was small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}.was s{font:600 16px/1.3 var(--text);color:var(--soft)}
.to{margin-top:12px;border-radius:32px;background:var(--surface);overflow:hidden}.to .vis{height:150px}.to p{padding:0 20px 18px!important}.to small{display:block;font:600 14px/1.3 var(--text)}.to b{display:block;font:600 28px/1.1 var(--text);letter-spacing:-.03em;margin:2px 0 4px}.to span{color:var(--soft)}
dl{display:grid;grid-template-columns:repeat(4,1fr);margin-top:14px!important}dl div{border-left:1px solid var(--border);padding-left:10px}dl div:first-child{border:0;padding:0}dt{font:500 14px/1.3 var(--text);color:var(--soft)}dd{font:300 28px/1.15 var(--text);letter-spacing:-.04em;margin:0}`,
  };

  S["dash-done"] = {
    tone: "black",
    html: `<div class="top"><a class="ib" href="#dash" aria-label="Back to chat">${icon("ArrowLeft", 22)}</a></div>
<p class="mk" data-if="!y.undone">${icon("Check", 44)}</p>
<h1 class="t1"><span data-if="!y.undone">Dinner is changed</span><span data-if="y.undone">Change taken back</span></h1>
<p class="soft" data-if="!y.undone">Your shopping list and totals use the new dinner.</p><p class="soft" data-if="y.undone">Dinner is the way it was before.</p>
<div class="din" data-if="!y.undone">${vis(NEW)}<small>Tonight at <span data-text="dinner.time"></span></small><b>Lemon chicken, rice and broccoli</b><small>586 kcal</small></div>
<div class="din" data-if="y.undone">${vis("shrimp")}<small>Tonight at <span data-text="dinner.time"></span></small><b>Shrimp skewers and rice</b><small>564 kcal</small></div>
<div class="foot"><div class="cap" data-if="!y.undone"><span>Changed just now<small>Not what you meant?</small></span><button class="go calm" data-set="dinner=shrimp;y.undone=1">Undo</button></div>
<div class="cap" data-if="y.undone"><span>Lemon chicken<small>586 kcal, 55 g protein</small></span><button class="go" data-set="dinner=${NEW};y.undone=">Switch</button></div>
<a class="btn white" href="#today">See today</a></div>`,
    css: `.mk{width:76px;height:76px;border-radius:99px;background:var(--yellow);color:var(--text-primary);display:grid;place-items:center;margin:8px 0 22px!important}h1{margin-bottom:10px!important}.din{margin-top:28px;border-top:1px solid var(--track);padding-top:20px}.din .vis{height:170px;border-radius:32px;margin-bottom:14px}.din small{display:block;font:500 14px/1.4 var(--text);color:var(--soft)}.din b{display:block;font:600 20px/1.25 var(--text)}.cap{background:var(--track)}`,
  };

  const past = [["Today", [["What can I eat after a run?", "dash"], ["Can you change my dinner?", "dash-action"]]], ["This week", [["How did my week go?", "weekly-review"], ["Should my calories change?", "target-proposal"], ["How much protein is in two eggs?", "dash"]]], ["Earlier", [["What goes on a quick salad?", "dash"], ["Why am I hungry at four?", "dash"]]]];
  S["dash-history"] = {
    html: `<div class="top">${back("dash")}<a class="chip" href="#dash" data-set="y.sent=;y.q=;y.att=">${icon("SquarePen", 16)}New chat</a></div>
<h1 class="t1">Past chats</h1>
<label class="q">${icon("Search", 20)}<input data-filter="hist" type="search" aria-label="Search your questions" placeholder="Find a question"></label>
<ul data-list="hist">${past.flatMap(([when, qs]) => qs.map(([q, to], i) => `<li data-k="${q}"><a href="#${to}" data-set="y.q=${q};y.sent=${to === "dash" ? "1" : ""}">${i ? "" : `<small>${when}</small>`}${q}</a></li>`)).join("")}</ul>
<p class="soft" data-none="hist" hidden>No question has those words. Try fewer words.</p><div class="foot"></div>`,
    css: `.q{display:flex;align-items:center;gap:10px;margin:18px 0 8px;padding:0 18px;border-radius:99px;background:var(--surface)}.q input{flex:1;min-width:0;height:52px;border:0;background:none;font:500 16px/1 var(--text);outline:0;color:inherit}.q input::placeholder{color:var(--text-muted);opacity:1}
li a{display:block;padding:18px 0;border-bottom:1px solid var(--border);font:600 24px/1.18 var(--text);letter-spacing:-.025em;text-wrap:balance}li small{display:block;margin-bottom:8px;font:600 14px/1 var(--text);letter-spacing:0;color:var(--soft)}`,
  };

  const words = ["What", "can", "I", "cook", "tonight", "with", "chicken", "and rice?"];
  S["dash-voice"] = {
    tone: "black",
    html: `<div class="top"><a class="ib" href="#dash" data-back aria-label="Close">${icon("X", 22)}</a><span class="lab" data-clock="8" data-while="!y.pause">0:08</span></div>
<h1 class="lab"><span data-if="!y.pause">Listening</span><span data-if="y.pause">Paused</span></h1>
<p class="live">${words.map((w, i) => `<span class="w${i}">${w}</span>`).join(" ")}</p>
<p class="lab hint">Sample words. Your own appear as you talk.</p>
<div class="foot"><button class="btn white" data-toggle="y.pause"><span data-if="!y.pause">Pause</span><span data-if="y.pause">Keep listening</span></button>
<a class="go" href="#dash" data-back data-set="y.q=What can I cook tonight with chicken and rice?;y.sent=1;y.pause=">Send question</a></div>`,
    css: `.live{margin:18px 0!important;font:300 56px/1.08 var(--text);letter-spacing:-.045em}.live span{transition:opacity .1s}${words.map((_, i) => `.w${i}{opacity:clamp(0%,calc((100% - var(--t,100%) - ${i * 10 - 1}%) * 40),100%)}`).join("")}.hint{margin-top:8px!important}.btn{width:calc(100% - 16px)}.go{margin:0 8px}.lab span{font-variant-numeric:tabular-nums}`,
  };

  S["dash-attach"] = {
    over: "dash",
    html: `<h1 class="t2">Add to your question</h1>
<div class="g"><a class="ph" href="#dash" data-back data-set="y.att=photo">${photo("salad", "")}<span>Take a photo</span></a>
<a href="#dash" data-back data-set="y.att=code">${icon("ScanBarcode", 32)}<span>Scan a barcode</span></a>
<a href="#dash" data-back data-set="y.att=label">${icon("ScanText", 32)}<span>Read a label</span></a>
<a class="wt" href="#dash" data-back data-set="y.att=weigh"><b>169.8</b><span>Add a weigh-in</span></a></div>
<button class="btn soft" data-close>Cancel</button>`,
    css: `h1{margin-bottom:16px!important}.g{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px}.g a{min-height:104px;border-radius:20px;background:var(--surface);padding:16px;display:flex;flex-direction:column;justify-content:space-between;gap:10px;font:600 16px/1.2 var(--text)}.g .ph{grid-column:1/-1;position:relative;padding:0;overflow:hidden;min-height:168px}.ph img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.ph span{position:absolute;left:12px;bottom:12px;background:var(--background);border-radius:99px;padding:10px 16px}.g .wt{grid-column:1/-1;flex-direction:row;align-items:center;min-height:80px}.wt b{font:300 40px/1 var(--text);letter-spacing:-.04em}`,
  };

  S["weekly-review"] = {
    html: `<div class="top">${back("dash")}<span class="lab">Dec 20 to 26</span></div>
${face("av")}
<h1 class="t1">Your week, in short</h1>
<div class="letter"><p>You ticked off <b>29 of 35</b> meals. Lunch was your most steady one.</p>
<p>You ate about <b>2,240 kcal</b> and <b>138 g</b> protein a day. Your protein goal is 150 g, so one bigger snack would close most of that gap.</p>
<p>You trained on <b>4 days</b> and slept <b>7 h 10 min</b> a night on average.</p>
<p>One idea for next week: put eggs or yogurt in your morning snack.</p><p class="sig">Written from your seven days of totals.</p></div>
<div class="foot"><a class="btn" href="#target-proposal">See the new target</a></div>`,
    css: `.av{width:72px;height:72px}.av img{width:72px;height:72px;object-fit:contain}h1{margin:12px 0 18px!important;max-width:9ch;font-size:52px}.letter p{font:400 20px/1.5 var(--text);letter-spacing:-.01em;margin-bottom:16px!important}.letter b{font-weight:700}.letter .sig{font:500 14px/1.4 var(--text);color:var(--soft);border-top:1px solid var(--border);padding-top:14px}`,
  };

  S["target-proposal"] = {
    html: `<div class="top">${back("dash")}<a class="ib" href="#burn" aria-label="How this was worked out">${icon("CircleHelp", 22)}</a></div>
<h1 class="t2">A new daily target</h1>
<p class="old"><span>Now</span><b>2,195</b></p>
<p class="new"><span>Suggested</span><b class="n1">2,255</b><small>kcal a day, 60 more</small></p>
<table><tr><th></th><th>Now</th><th>New</th></tr><tr><th>Protein</th><td>150 g</td><td>150 g</td></tr><tr><th>Carbs</th><td>230 g</td><td>245 g</td></tr><tr><th>Fat</th><td>75 g</td><td>75 g</td></tr></table>
<p class="soft why">Your last two weeks of food and weigh-ins point a little higher. You decide.</p>
<div class="foot"><a class="btn" data-if="!y.prop" href="#targets" data-set="y.prop=1;y.kcal=2255;y.c=245;y.mode=g">Use the new target</a><a class="btn soft" data-if="!y.prop" href="#dash" data-back data-toast="Kept at 2,195">Keep 2,195</a>
<div class="cap" data-if="y.prop"><span>New target saved<small>2,255 kcal a day</small></span><button class="go calm" data-set="y.prop=;y.kcal=2195;y.c=230">Undo</button></div></div>`,
    css: `.old{display:flex;align-items:baseline;justify-content:space-between;margin-top:22px!important;padding-bottom:12px;border-bottom:1px solid var(--border);color:var(--soft)}.old b{font:300 40px/1 var(--text);letter-spacing:-.04em;text-decoration:line-through;text-decoration-thickness:2px}.new{margin-top:14px!important}.new span{display:block;font:600 16px/1.3 var(--text)}.new b{display:block;font-size:112px;margin:6px 0 16px!important}.new small{font:500 16px/1.3 var(--text);color:var(--soft)}
table{width:100%;border-collapse:collapse;margin-top:22px;text-align:right}th,td{padding:10px 0;border-bottom:1px solid var(--border);font:500 16px/1.3 var(--text)}th{text-align:left;font-weight:600}tr:first-child th{text-align:right;color:var(--soft);font-size:14px}td{color:var(--soft)}td:last-child{color:var(--fg);font-weight:700}.why{margin:14px 0 0!important}`,
  };

  /* ───────── Body ───────── */
  const weeks = [["Dec 20", 169.8], ["Dec 13", 170.2], ["Dec 6", 170.4], ["Nov 29", 170.8], ["Nov 22", 171.3], ["Nov 15", 171.9], ["Nov 8", 172.0]];
  const nights = [["Sun", 410], ["Mon", 425], ["Tue", 390], ["Wed", 460], ["Thu", 435], ["Fri", 450], ["Last night", 440]];
  const hm = (m) => `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;

  S.body = {
    html: `<div class="top">${back("today")}<span class="hb">${ib("dash", "MessageCircle", "Ask Dash")}${ib("account", "Settings", "Account")}</span></div>
<h1 class="t1">Body</h1>
<a class="wt" href="#body-weight"><span class="lab">Weight, this week</span><b class="n1">169.8</b><span class="lab">lb on average, 0.4 lower than last week</span></a>
<a class="sl" href="#body-sleep">${img("pet/scene/pond-sky.webp", "")}<span><small>Sleep last night</small><b>7 h 20 min</b></span></a>
<a class="rc" href="#body-sleep"><span><small>Recovery</small><b>Steady</b></span><span><small>Resting heart</small><b>58</b></span><span><small>Readiness</small><b>78</b></span></a>
<div class="more"><a href="#exercise-log">${icon("Activity", 24)}Activity</a><a href="#burn">${icon("Flame", 24)}What you burn</a><a href="#sources">${icon("Plug", 24)}Connected apps</a></div><div class="foot"></div>`,
    css: `.hb{display:flex;gap:8px}h1{margin-bottom:16px!important}.wt{display:block;padding:4px 0 20px}.wt b{display:block;font-size:112px;margin:10px 0 12px!important}.sl{position:relative;display:block;height:200px;border-radius:32px;overflow:hidden}.sl img{width:100%;height:100%;object-fit:cover;object-position:50% 55%}.sl>span{position:absolute;left:12px;bottom:12px;padding:12px 18px;border-radius:20px;background:var(--background)}.sl small{display:block;font:500 14px/1.3 var(--text);color:var(--text-muted)}.sl b{font:600 28px/1.15 var(--text);letter-spacing:-.03em}
.rc{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:8px;margin-top:10px;padding:18px 20px;border-radius:32px;background:var(--ice)}.rc small{display:block;font:500 14px/1.3 var(--text)}.rc b{font:600 24px/1.3 var(--text);letter-spacing:-.02em}
.more{display:grid;grid-template-columns:repeat(3,1fr);margin-top:14px}.more a{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:84px;text-align:center;font:600 14px/1.25 var(--text)}`,
  };

  S["body-weight"] = {
    html: `<div class="top">${back("body")}<span class="lab">Weekly averages, lb</span></div>
<h1 class="t2">Weight trend</h1>
<ol>${weeks.map(([d, v], i) => { const c = i < weeks.length - 1 ? v - weeks[i + 1][1] : null; return `<li><span>Week of ${d}</span><b>${v.toFixed(1)}</b><small>${c === null ? "First week" : `${c > 0 ? "+" : "−"}${Math.abs(c).toFixed(1)}`}</small></li>`; }).join("")}</ol>
<p class="lab say">One day moves a lot. A weekly average shows the direction. A very odd day is held back from the trend.</p>
<a class="link" href="#burn">See what you burn</a><div class="foot"><a class="btn" href="#weight">Log today's weight</a></div>`,
    css: `ol{margin-top:12px!important}li{display:grid;grid-template-columns:1fr auto 52px;align-items:baseline;gap:12px;padding:9px 0;border-bottom:1px solid var(--border)}li span{font:500 14px/1.3 var(--text);color:var(--soft)}li b{font:300 40px/1 var(--text);letter-spacing:-.04em;font-variant-numeric:tabular-nums;color:var(--soft)}li small{text-align:right;font:500 14px/1 var(--text);color:var(--soft)}li:first-child{display:block;border:0;border-radius:32px;background:var(--primary);color:var(--on-primary);padding:18px 24px}li:first-child span,li:first-child small{color:var(--on-primary-muted)}li:first-child b{display:block;font-size:80px;color:var(--on-primary);margin:4px 0}li:first-child small{display:block;text-align:left}li:first-child small:after{content:" from last week"}.say{margin:16px 0!important}`,
  };

  const beds = [["1000", "10:00", 1320], ["1030", "10:30", 1350], ["1100", "11:00", 1380], ["1130", "11:30", 1410]], wakes = [["600", "6:00", 360], ["630", "6:30", 390], ["700", "7:00", 420], ["730", "7:30", 450]];
  const combos = beds.flatMap(([b, , bm]) => wakes.map(([w, , wm]) => [b, w, 1440 - bm + wm]));
  S["body-sleep"] = {
    html: `<div class="hero">${img("pet/scene/pond-sky.webp", "A calm pond under an evening sky")}<div class="top">${back("body")}<a class="ib" href="#sources" aria-label="Connected apps">${icon("Plug", 22)}</a></div>
<div class="big"><h1 class="lab">Sleep and recovery</h1><p data-if="!y.slept"><b>7 h 20 min</b><small>Last night, from Oura</small></p>${combos.map(([b, w, m]) => `<p data-if="y.slept & y.bed=${b} & y.wake=${w}"><b>${hm(m)}</b><small>Last night, logged here</small></p>`).join("")}</div></div>
<ul>${nights.slice(0, -1).concat([["Last night", 440, "!y.slept"]], combos.map(([b, w, m]) => ["Last night", m, `y.slept & y.bed=${b} & y.wake=${w}`])).map(([d, m, when]) => `<li${when ? ` data-if="${when}"` : ""}><span>${d}</span><i class="bar" style="--v:${Math.round(m / 5.4)}%"><i></i></i><b>${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}</b></li>`).join("")}</ul>
<p class="lab"><span data-if="!y.slept">Average this week: 7 h 10 min. </span>Resting heart rate 58.</p>
<div class="foot"><a class="btn" href="#sleep-log">Log last night</a></div>`,
    css: `.hero{position:relative;margin:calc(var(--top)*-1) -16px 14px;height:352px}.hero>img{width:100%;height:100%;object-fit:cover}.hero .top{position:absolute;left:16px;right:16px;top:var(--top)}.hero .ib{background:var(--background)}.big{position:absolute;left:16px;right:16px;bottom:16px;padding:18px 22px;border-radius:32px;background:var(--background)}.big b{display:block;font:300 56px/1.05 var(--text);letter-spacing:-.045em}.big small{font:500 14px/1.3 var(--text);color:var(--text-muted)}
li{display:grid;grid-template-columns:80px 1fr 40px;gap:12px;align-items:center;min-height:30px;font:500 14px/1 var(--text)}li b{text-align:right}ul{margin-bottom:10px!important}`,
  };

  S["sleep-log"] = {
    over: "body-sleep",
    html: `<div class="hd"><h1 class="t3">Log last night</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
${combos.map(([b, w, m]) => `<p class="tot" data-if="y.bed=${b} & y.wake=${w}">${hm(m)}</p>`).join("")}
<h2 class="lab">Went to bed, PM</h2><div class="pick">${beds.map(([b, l]) => `<button data-set="y.bed=${b}" data-on="y.bed=${b}">${l}</button>`).join("")}</div>
<h2 class="lab">Woke up, AM</h2><div class="pick">${wakes.map(([w, l]) => `<button data-set="y.wake=${w}" data-on="y.wake=${w}">${l}</button>`).join("")}</div>
<a class="btn" href="#body-sleep" data-back data-set="y.slept=1">Save sleep</a>`,
    css: `.hd{display:flex;align-items:center;justify-content:space-between}.tot{margin:14px 0 18px!important;text-align:center;font:300 56px/1 var(--text);letter-spacing:-.045em}h2{margin:12px 0 8px!important}.pick{display:grid;grid-template-columns:repeat(4,1fr);background:var(--surface);border-radius:99px;padding:4px}.pick button{min-height:52px;text-align:center;border-radius:99px;font:600 16px/1 var(--text)}.pick [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.btn{margin-top:22px}`,
  };

  const days = [["S", 0], ["M", 45], ["T", 0], ["W", 50], ["T", 30], ["F", 40]];
  S["exercise-log"] = {
    html: `<div class="top">${back("body")}<a class="chip" href="#sources">${icon("Plug", 16)}Sources</a></div>
<h1 class="t2">Activity</h1><p class="tot"><b>165</b> active minutes, Sunday to Friday<span data-if="y.added">, plus <em data-text="y.min"></em> today</span></p>
<div class="cols">${days.map(([d, m]) => `<span><i style="--v:${m}%"></i><small>${m}</small><b>${d}</b></span>`).join("")}<span class="now"><i data-if="y.added" data-bar="y.min"></i><small data-if="y.added" data-text="y.min"></small><small data-if="!y.added">0</small><b>Today</b></span></div>
<ul><li data-if="y.added"><b>Today</b><span><em data-if="y.ex=walk">Walk</em><em data-if="y.ex=run">Run</em><em data-if="y.ex=ride">Ride</em><em data-if="y.ex=lift">Strength</em>, <em data-text="y.min"></em> min</span><button class="link" data-set="y.added=">Remove</button></li>
<li><b>Fri</b><span>Strength, 40 min</span><small>Logged here</small></li><li><b>Thu</b><span>Walk, 30 min</span><small>Apple Health</small></li><li><b>Wed</b><span>Ride, 50 min</span><small>Apple Health</small></li></ul>
<div class="log"><h2 class="t3">Log a session</h2>
<div class="kind">${[["walk", "Walk"], ["run", "Run"], ["ride", "Ride"], ["lift", "Strength"]].map(([k, l]) => `<button data-set="y.ex=${k}" data-on="y.ex=${k}">${l}</button>`).join("")}</div>
<div class="eff">${[["easy", "Easy"], ["mod", "Medium"], ["hard", "Hard"], ["max", "All out"]].map(([k, l]) => `<button data-set="y.effort=${k}" data-on="y.effort=${k}">${l}</button>`).join("")}</div>
<div class="min"><button class="ib" data-step="y.min" data-from="30" data-by="-5" data-min="5" aria-label="Five minutes less">${icon("Minus", 20)}</button><span><b data-text="y.min">30</b> minutes</span><button class="ib" data-step="y.min" data-from="30" data-by="5" data-max="100" aria-label="Five minutes more">${icon("Plus", 20)}</button></div></div>
<div class="foot"><button class="btn" data-set="y.added=1" data-toast="Session added">Add session</button></div>`,
    css: `.tot{margin:8px 0 16px!important;color:var(--soft)}.tot b{color:var(--fg)}em{font-style:normal}.cols{display:grid;grid-template-columns:repeat(7,1fr);gap:8px}.cols>span{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px;height:118px}.cols i{display:block;width:100%;height:var(--v,0%);max-height:72px;flex:none;border-radius:8px;background:var(--primary)}.cols small{font:500 12px/1 var(--text);color:var(--soft)}.cols b{font:600 12px/1 var(--text)}.now i{background:var(--primary)}
ul{margin:18px 0!important}li{display:grid;grid-template-columns:56px 1fr auto;align-items:center;min-height:52px;border-bottom:1px solid var(--border)}li b{font:600 14px/1 var(--text)}li small{font:500 14px/1 var(--text);color:var(--soft)}
.log{background:var(--surface);border-radius:32px;padding:18px 14px;display:grid;gap:10px}.kind,.eff{display:grid;grid-template-columns:repeat(4,1fr);background:var(--background);border-radius:99px;padding:3px}.kind button,.eff button{min-height:44px;text-align:center;border-radius:99px;font:600 14px/1 var(--text)}.log [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.min{display:flex;align-items:center;justify-content:space-between}.min .ib{background:var(--background)}.min b{font:300 40px/1 var(--text);letter-spacing:-.04em}.foot .btn{width:calc(100% - 16px)}`,
  };

  S.burn = {
    html: `<div class="top">${back("body")}<a class="chip" href="#auto-targets">Daily changes</a></div>
<h1 class="t2">What you burn</h1>
<dl><div><dt>You eat, on an average day</dt><dd>2,240</dd></div><div><dt><i>plus</i> energy from your body, since your trend weight went down 0.6 lb in two weeks</dt><dd>150</dd></div></dl>
<div class="eq"><span><i>equals</i> what you burn in a day</span><b class="n1">2,390</b><span>kcal, likely 2,250 to 2,530</span></div>
<p>Your target is <b data-text="y.kcal"></b>. That is what you eat toward, and you can change it.</p>
<p class="soft">Your watch reads about 420 active kcal a day. We do not add it to your target.</p>
<div class="foot"><a class="btn" href="#targets">Change my target</a><a class="btn soft" href="#body-weight">See the weight trend</a></div>`,
    css: `h1{margin-bottom:18px!important}dl div{display:grid;grid-template-columns:1fr auto;gap:16px;align-items:end;padding:14px 0;border-bottom:1px solid var(--border)}dt{font:500 16px/1.35 var(--text)}i{font-style:normal;font-weight:700}dd{margin:0;font:300 40px/1 var(--text);letter-spacing:-.04em}.eq{padding:18px 0;border-bottom:3px solid var(--primary);border-top:3px solid var(--primary);margin-top:-1px}.eq span{display:block;font:500 16px/1.35 var(--text)}.eq b{display:block;margin:12px 0!important;font-size:112px}p{margin-top:14px!important}p b{font-weight:700}`,
  };

  S.sources = {
    html: `<div class="top">${back("body")}<a class="ib" href="#account" aria-label="Account">${icon("Settings", 22)}</a></div>
<h1 class="t2">Connected apps</h1>
<section><h2 class="t3">Apple Health</h2><p class="when"><b>6:10</b><span>AM today. Steps, energy and weight, sent by a Shortcut.</span></p><a class="link" href="#shortcut">Set up the Shortcut</a></section>
<section data-if="y.oura"><h2 class="t3">Oura</h2><p class="when"><b>6:45</b><span>AM today. Sleep and readiness from your ring.</span></p><button class="link" data-if="!y.dis" data-set="y.dis=1">Disconnect</button><button class="link bad" data-if="y.dis" data-set="y.oura=;y.dis=">Tap again to disconnect</button></section>
<section data-if="!y.oura"><h2 class="t3">Oura</h2><p class="soft">Not connected. Your past nights stay here.</p><button class="link" data-set="y.oura=1" data-toast="Oura connected">Connect Oura</button></section>
<section><h2 class="t3">Health Auto Export</h2><p class="soft">Not set up. A paid iPhone app that sends data on its own.</p><a class="link" href="#shortcut">See the steps</a></section>
<div class="foot"><a class="btn" href="#offline">Sync now</a></div>`,
    css: `h1{margin-bottom:8px!important}section{padding:18px 0 6px;border-bottom:1px solid var(--border)}.when{display:grid;grid-template-columns:auto 1fr;gap:16px;align-items:center;margin-top:8px!important}.when b{font:300 56px/1 var(--text);letter-spacing:-.045em}.when span{font:500 14px/1.4 var(--text);color:var(--soft)}section .soft{margin-top:6px!important}.bad{color:var(--danger)}`,
  };

  const steps = [["Get your one-time code", `<p data-if="!y.code1">It works once. Keep it on your phone.</p><button class="chip" data-if="!y.code1" data-set="y.code1=1">Show the code</button><p class="key" data-if="y.code1">SAMPLE-4F8K-29QD</p><button class="chip" data-if="y.code1" data-toast="Code copied">${icon("Copy", 16)}Copy code</button>`], ["Make the Shortcut", `<p>In the Shortcuts app, make one named <b>Send Health to JADOS</b> and paste the code in it.</p>`], ["Allow Health access", `<p>Say yes to steps, active energy, weight and sleep.</p>`], ["Run it, then repeat daily", `<p>Run it once. Then set it to run every day at a time your phone is unlocked.</p>`]];
  S.shortcut = {
    tone: "grey",
    html: `<div class="top">${back("sources")}<span class="lab">About 5 minutes</span></div>
<h1 class="t2">Connect Apple Health</h1>
<ol>${steps.map(([t, body], i) => `<li><b class="n2">${i + 1}</b><div><h2 class="t4">${t}</h2>${body}</div><button data-toggle="y.s${i}" data-on="y.s${i}" aria-label="Step ${i + 1} done">${icon("Check", 22)}</button></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#sources" data-back>Finish setup</a></div>`,
    css: `h1{margin-bottom:16px!important}ol{display:grid;gap:10px}li{display:grid;grid-template-columns:36px 1fr 44px;gap:12px;align-items:start;padding:18px 14px;border-radius:32px;background:var(--background)}li p{margin-top:6px!important;font:400 16px/1.45 var(--text);color:var(--soft)}li p b{font:600 16px/1.45 var(--text);color:var(--fg)}li .chip{margin-top:10px;background:var(--surface)}.key{font:600 20px/1.3 var(--text)!important;color:var(--fg)!important;overflow-wrap:anywhere}li>button{width:44px;height:44px;border-radius:99px;background:var(--surface);display:grid;place-items:center;color:var(--text-muted)}li>[aria-pressed=true]{background:var(--primary);color:var(--on-primary)}`,
  };

  /* ───────── Account ───────── */
  const index = [["Your day", [["account-profile", "Your details"], ["schedule", "Meals and reminders"], ["calendar-feed", "Calendar link"], ["auto-targets", "Daily changes"], ["body", "Body"], ["dash-look", "Dash's look"]]],
    ["Your data", [["sources", "Connected apps"], ["connections", "AI apps"], ["export", "Download"], ["processors", "Who handles it"], ["privacy", "Privacy"], ["delete", "Delete account"]]]];
  S.account = {
    html: `<div class="top">${back("today")}${ib("dash", "MessageCircle", "Ask Dash")}</div>
<h1 class="t2">Account</h1>
<a class="tg" href="#targets"><span>Daily target ${icon("ChevronRight", 20)}</span><b><em data-text="y.kcal">2195</em><small>kcal</small></b><dl><div><dt>Protein</dt><dd><em data-text="y.p">150</em> g</dd></div><div><dt>Carbs</dt><dd><em data-text="y.c">230</em> g</dd></div><div><dt>Fat</dt><dd><em data-text="y.f">75</em> g</dd></div></dl></a>
<div class="idx">${index.map(([h, l]) => `<nav aria-label="${h}"><h2 class="lab">${h}</h2>${l.map(([to, t]) => `<a href="#${to}">${t}</a>`).join("")}</nav>`).join("")}</div>
<div class="app"><a class="chip" href="#feedback">Send feedback</a><a class="chip" href="#tour">Take the tour</a><a class="chip" href="#install">Install the app</a><a class="chip" href="#ob-start">Set up again</a></div>
<a class="out" href="#sign-out">Sign out</a><div class="foot"></div>`,
    css: `h1{margin-bottom:14px!important}.tg{display:block;border-radius:32px;background:var(--capsule);color:var(--on-primary)!important;padding:18px 24px}.tg>span{display:flex;justify-content:space-between;font:500 14px/1.3 var(--text);color:var(--on-primary-muted)}.tg>b{display:block;font:300 72px/1.05 var(--text);letter-spacing:-.05em}em{font-style:normal}.tg b small{font:500 14px/1 var(--text);letter-spacing:0;margin-left:8px;color:var(--on-primary-muted)}dl{display:grid;grid-template-columns:repeat(3,1fr);margin-top:8px!important;border-top:1px solid var(--track);padding-top:10px!important}dt{font:500 12px/1.3 var(--text);color:var(--on-primary-muted)}dd{margin:0;font:600 20px/1.2 var(--text)}dl div:nth-child(2) dd{color:var(--carbs)}dl div:nth-child(3) dd{color:var(--fat)}
.idx{display:grid;grid-template-columns:1fr 1fr;gap:0 16px;margin-top:22px}.idx h2{padding-bottom:8px;border-bottom:3px solid var(--primary)}.idx a{display:flex;align-items:center;min-height:54px;border-bottom:1px solid var(--border);font:600 18px/1.15 var(--text);letter-spacing:-.02em;padding:6px 0}.app{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}.out{display:flex;align-items:center;justify-content:center;min-height:56px;margin-top:16px!important;font:600 16px/1 var(--text)}`,
  };

  const field = (id, label, val, unit = "", mode = "text") => `<label><span>${label}</span><input data-key="y.${id}" value="${val}" inputmode="${mode}" aria-label="${label}"><em>${unit}</em></label>`;
  const picks = (key, list) => list.map(([k, l]) => `<button class="chip" data-set="y.${key}=${k}" data-on="y.${key}=${k}">${l}</button>`).join("");
  S["account-profile"] = {
    html: `<div class="top">${back("account")}<span class="lab">Used to size your meals</span></div><h1 class="t2">Your details</h1>
<div class="f">${field("name", "Name", "Sam")}${field("age", "Age", "31", "years", "numeric")}${field("hgt", "Height", "5 ft 8", "in")}${field("wgt", "Weight", "170", "lb", "decimal")}${field("bf", "Body fat", "", "%, optional", "decimal")}</div>
<h2 class="lab">Sex</h2><div class="pk">${picks("sex", [["f", "Female"], ["m", "Male"], ["none", "Prefer not to say"]])}</div>
<h2 class="lab">Goal</h2><div class="pk">${picks("goal", [["lose", "Lose fat"], ["recomp", "Trade fat for muscle"], ["hold", "Hold steady"], ["gain", "Build muscle"]])}</div>
<div class="ml"><h2 class="t4">Meals a day</h2><button class="ib" data-step="y.meals" data-from="5" data-by="-1" data-min="3" aria-label="One meal fewer">${icon("Minus", 20)}</button><b data-text="y.meals">5</b><button class="ib" data-step="y.meals" data-from="5" data-by="1" data-max="6" aria-label="One meal more">${icon("Plus", 20)}</button></div>
<div class="foot"><a class="btn" href="#account" data-back data-toast="Details saved">Save details</a></div>`,
    css: `h1{margin-bottom:8px!important}label{display:grid;grid-template-columns:92px 1fr auto;align-items:center;gap:8px;min-height:60px;border-bottom:1px solid var(--border)}label span{font:500 14px/1.3 var(--text);color:var(--soft)}label input{width:100%;min-width:0;height:48px;border:0;background:none;font:600 20px/1.2 var(--text);color:inherit}label em{font:500 14px/1 var(--text);font-style:normal;color:var(--soft)}h2.lab{margin:18px 0 8px!important}.pk{display:flex;flex-wrap:wrap;gap:8px}.ml{display:grid;grid-template-columns:1fr 44px 40px 44px;align-items:center;margin-top:20px}.ml>b{text-align:center;font:300 40px/1 var(--text)}`,
  };

  const macro = (k, pk, label, grams, pct) => `<li><span>${label}</span><button class="ib" data-if="y.mode=g" data-step="y.${k}" data-from="${grams}" data-by="-5" data-min="20" aria-label="Less ${label.toLowerCase()}">${icon("Minus", 20)}</button><button class="ib" data-if="y.mode=pct" data-step="y.${pk}" data-from="${pct}" data-by="-1" data-min="5" aria-label="Less ${label.toLowerCase()}">${icon("Minus", 20)}</button><b data-if="y.mode=g"><em data-text="y.${k}">${grams}</em><small>g</small></b><b data-if="y.mode=pct"><em data-text="y.${pk}">${pct}</em><small>%</small></b><button class="ib" data-if="y.mode=g" data-step="y.${k}" data-from="${grams}" data-by="5" data-max="600" aria-label="More ${label.toLowerCase()}">${icon("Plus", 20)}</button><button class="ib" data-if="y.mode=pct" data-step="y.${pk}" data-from="${pct}" data-by="1" data-max="80" aria-label="More ${label.toLowerCase()}">${icon("Plus", 20)}</button></li>`;
  S.targets = {
    tone: "grey",
    html: `<div class="top">${back("account")}<a class="chip" href="#target-mode"><span data-if="y.mode=g">Grams</span><span data-if="y.mode=pct">Percent</span>${icon("ChevronDown", 16)}</a></div>
<h1 class="lab">Daily targets</h1>
<div class="cal"><button class="ib" data-step="y.kcal" data-from="2195" data-by="-25" data-min="1200" aria-label="25 calories less">${icon("Minus", 24)}</button><p><b data-text="y.kcal">2195</b><small>kcal a day</small></p><button class="ib" data-step="y.kcal" data-from="2195" data-by="25" data-max="5000" aria-label="25 calories more">${icon("Plus", 24)}</button></div>
<ul>${macro("p", "pp", "Protein", 150, 27)}${macro("c", "pc", "Carbs", 230, 42)}${macro("f", "pf", "Fat", 75, 31)}</ul>
<p class="lab say" data-if="y.mode=g">Protein and carbs are 4 kcal a gram. Fat is 9.</p><p class="lab say" data-if="y.mode=pct">The three should add up to 100.</p>
<a class="link" href="#auto-targets">See today's daily change</a>
<div class="foot"><a class="btn" href="#account" data-toast="Targets saved">Save targets</a></div>`,
    css: `h1{text-align:center}em{font-style:normal}.cal{display:flex;align-items:center;justify-content:space-between;margin:8px 0 22px}.cal p{text-align:center}.cal b{display:block;font:300 88px/1 var(--text);letter-spacing:-.05em;font-variant-numeric:tabular-nums}.cal small{font:500 14px/1 var(--text);color:var(--soft)}ul{display:grid;gap:8px}li{display:grid;grid-template-columns:1fr 44px 96px 44px;align-items:center;min-height:80px;padding:0 14px 0 20px;border-radius:32px;background:var(--background)}li>span{font:600 16px/1.2 var(--text)}li .ib{background:var(--surface)}li b{text-align:center;font:300 40px/1 var(--text);letter-spacing:-.04em}li small{font:500 14px/1 var(--text);letter-spacing:0;margin-left:2px}.say{margin:14px 0 0!important;text-align:center}.link{justify-content:center}`,
  };

  S["target-mode"] = {
    over: "targets",
    html: `<div class="hd"><h1 class="t3">Grams or percent</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
<div class="both"><a href="#targets" data-back data-set="y.mode=g" data-on="y.mode=g"><b>Grams</b><span><em data-text="y.p">150</em> g<small>Protein</small></span><span><em data-text="y.c">230</em> g<small>Carbs</small></span><span><em data-text="y.f">75</em> g<small>Fat</small></span></a>
<a href="#targets" data-back data-set="y.mode=pct" data-on="y.mode=pct"><b>Percent</b><span><em data-text="y.pp">27</em>%<small>Protein</small></span><span><em data-text="y.pc">42</em>%<small>Carbs</small></span><span><em data-text="y.pf">31</em>%<small>Fat</small></span></a></div>
<p class="lab">One day, shown both ways. Tap the one you like to edit.</p>`,
    css: `.hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}.both{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px}.both a{display:grid;gap:14px;padding:18px;border-radius:32px;background:var(--surface)}.both b{font:600 16px/1 var(--text)}.both span{font:300 40px/1 var(--text);letter-spacing:-.04em}.both small{display:block;margin-top:2px;font:500 14px/1.2 var(--text);letter-spacing:0}.both em{font-style:normal}.both [data-lit]{background:var(--primary);color:var(--on-primary)!important}`,
  };

  S["auto-targets"] = {
    html: `<div class="top">${back("body")}<a class="chip" href="#burn">What you burn</a></div>
<h1 class="t2">Targets that adjust</h1>
<p class="num"><b class="n1" data-if="y.auto">2,195</b><b class="n1" data-if="!y.auto">2,145</b><span data-if="y.auto">kcal for today</span><span data-if="!y.auto">your base number, from tomorrow</span></p>
<ol data-if="y.auto"><li><span>Your base number</span><b>2,145</b></li><li><span>Yesterday you trained for 40 minutes</span><b>+80</b></li><li><span>Your sleep was close to usual</span><b>0</b></li><li><span>Your week ran a little over</span><b>−30</b></li><li class="sum"><span>Today</span><b>2,195</b></li></ol>
<p class="lab" data-if="y.auto">Likely range today: 2,100 to 2,290 kcal. Protein stays the same.</p>
<p class="soft" data-if="!y.auto">Your number stays the same every day. Today keeps the change it already has.</p>
<div class="foot"><div class="row"><span>Daily changes<small data-if="y.auto">On</small><small data-if="!y.auto">Off</small></span><button class="sw" data-toggle="y.auto" data-on="y.auto" aria-label="Daily changes"></button></div></div>`,
    css: `.num{margin:22px 0 18px!important}.num b{display:block;margin-bottom:10px!important;font-size:120px}.num span{color:var(--soft)}li{display:grid;grid-template-columns:1fr auto;gap:16px;align-items:center;min-height:56px;border-top:1px solid var(--border)}li b{font:600 20px/1 var(--text);font-variant-numeric:tabular-nums}.sum{border-top:3px solid var(--primary);font-weight:700}ol{margin-bottom:8px!important}.row{display:flex;justify-content:space-between;align-items:center;margin:0 8px;padding:12px 12px 12px 24px;border-radius:99px;background:var(--surface);font:600 16px/1.2 var(--text)}.row small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  const shifts = [["-30", "30 earlier", ["7:00 AM", "9:45 AM", "12:30 PM", "3:30 PM", "6:30 PM"]], ["-15", "15 earlier", ["7:15 AM", "10:00 AM", "12:45 PM", "3:45 PM", "6:45 PM"]], ["0", "Usual", ["7:30 AM", "10:15 AM", "1:00 PM", "4:00 PM", "7:00 PM"]], ["15", "15 later", ["7:45 AM", "10:30 AM", "1:15 PM", "4:15 PM", "7:15 PM"]], ["30", "30 later", ["8:00 AM", "10:45 AM", "1:30 PM", "4:30 PM", "7:30 PM"]]];
  const meals = ["breakfast", "snack1", "lunch", "snack2", "dinner"];
  S.schedule = {
    html: `<div class="top">${back("account")}<a class="chip" href="#calendar-feed">${icon("Calendar", 16)}Calendar link</a></div>
<h1 class="t2">Meals and reminders</h1>
<ol>${["Breakfast", "Morning snack", "Lunch", "Afternoon snack", "Dinner"].map((n, i) => `<li${i % 2 ? ` class="sn"` : ""}><b data-text="${meals[i]}.time"></b><a href="#meal-time" data-set="view=${meals[i]}" aria-label="Change ${n.toLowerCase()} time">${n}</a></li>`).join("")}</ol>
<h2 class="lab">Move the whole day</h2><div class="strip">${shifts.map(([k, l, t]) => `<button class="chip" data-set="y.shift=${k};${meals.map((m, i) => `time.${m}=${t[i]}`).join(";")}" data-on="y.shift=${k}">${l}</button>`).join("")}</div>
<div class="rm"><span><b>Reminders</b><small data-if="y.remind">On, at each meal time</small><small data-if="!y.remind">Off</small></span><button class="sw" data-toggle="y.remind" data-on="y.remind" aria-label="Reminders"></button></div><div class="foot"></div>`,
    css: `h1{margin-bottom:20px!important}ol li{display:grid;grid-template-columns:86px 1fr;gap:18px;align-items:stretch}li>b{padding-top:12px;text-align:right;font:600 14px/1.2 var(--text);font-variant-numeric:tabular-nums}li a{display:flex;align-items:center;min-height:68px;margin-bottom:6px;padding:0 20px;border-radius:20px;background:var(--capsule);color:var(--on-primary)!important;font:600 20px/1.2 var(--text);position:relative}li.sn a{min-height:48px;background:var(--surface);color:var(--text-primary)!important;font-size:16px}h2{margin:18px 0 8px!important}.rm{display:flex;justify-content:space-between;align-items:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--border)}.rm b{display:block;font:600 16px/1.3 var(--text)}.rm small{font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  S["calendar-feed"] = {
    html: `<div class="top">${back("account")}</div>
<h1 class="t1">Your meals in your calendar</h1>
<div class="link-box"><small>Your private link</small><p data-if="y.feed=a">webcal://jados.example/cal/sample-7k2m.ics</p><p data-if="y.feed=b">webcal://jados.example/cal/sample-9q4d.ics</p><button class="go" data-toast="Link copied">${icon("Copy", 18)}Copy link</button></div>
<p class="how">In your calendar app, choose <b>add a subscription</b> and paste the link. Your phone reminds you at each meal time.</p>
<p class="soft">Anyone with this link can see your meal times. Make a new one to shut the old one off.</p>
<h2 class="lab">What shows up today</h2><ul>${[["breakfast", "Breakfast"], ["lunch", "Lunch"], ["dinner", "Dinner"]].map(([m, n]) => `<li><b data-text="${m}.time"></b><span>${n}: <em data-text="${m}.name"></em></span></li>`).join("")}</ul>
<div class="foot"><button class="btn soft" data-if="y.feed=a" data-set="y.feed=b" data-toast="New link made">Make a new link</button><a class="btn soft" data-if="y.feed=b" href="#schedule">Change meal times</a></div>`,
    css: `h1{margin:4px 0 24px!important}.link-box{padding:24px;border-radius:32px 32px 32px 32px;background:var(--surface);display:grid;gap:12px}.link-box small{font:600 14px/1 var(--text)}.link-box p{font:600 24px/1.3 var(--text);letter-spacing:-.02em;overflow-wrap:anywhere}.go{background:var(--capsule);color:var(--on-primary)!important}.how{margin:24px 0 12px!important;font-size:20px;line-height:1.45}h2{margin:22px 0 6px!important}li{display:grid;grid-template-columns:78px 1fr;gap:10px;padding:12px 0;border-top:1px solid var(--border);font:500 14px/1.35 var(--text)}li b{font:600 14px/1.35 var(--text)}em{font-style:normal}.foot .btn{width:calc(100% - 16px)}`,
  };

  const keys = [["desk", "Claude Desktop", "Reads meals and targets", "Used yesterday"], ["code", "Claude Code", "Reads meals, adds water totals", "Used Dec 18"]];
  S.connections = {
    html: `<div class="top">${back("account")}<span class="lab">One key per app</span></div>
<h1 class="t2">AI apps</h1><p class="soft">Let another assistant read your data. You can take a key back at any time.</p>
<article data-if="y.newkey"><h2>My new app</h2><p>Reads meals and targets</p><footer><small>Not used yet</small><button class="link" data-set="y.newkey=">Remove key</button></footer></article>
${keys.map(([k, n, can, when]) => `<article data-if="!y.gone_${k}"><h2>${n}</h2><p>${can}</p><footer><small>${when}</small><button class="link" data-if="!y.rm_${k}" data-set="y.rm_${k}=1">Remove key</button><button class="link bad" data-if="y.rm_${k}" data-set="y.gone_${k}=1">Remove it now</button></footer></article>`).join("")}
<p class="soft none" data-if="y.gone_desk & y.gone_code & !y.newkey">No app has a key right now.</p>
<h2 class="lab">Copy the set-up line for</h2><div class="set">${["Claude Code", "Claude Desktop", "Antigravity", "AG-UI"].map((n) => `<button class="chip" data-toast="${n} set-up copied">${icon("Copy", 16)}${n}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#token">Make a new key</a></div>`,
    css: `h1{margin-bottom:6px!important}article{margin-top:14px;padding:18px 20px 8px;border-radius:32px;border:2px solid var(--primary)}h2{font:600 28px/1.1 var(--text);letter-spacing:-.03em}article p{margin:4px 0 10px!important}footer{display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--border)}footer small{font:500 14px/1.3 var(--text);color:var(--soft)}.bad{color:var(--danger)}.none{margin-top:24px!important}h2.lab{font:500 14px/1.3 var(--text);letter-spacing:0;margin:22px 0 10px!important}.set{display:flex;flex-wrap:wrap;gap:8px}`,
  };

  S.token = {
    over: "connections",
    html: `<div class="hd"><h1 class="t3">Your new key</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
<div class="k"><small>Shown once. Copy it now.</small><p>jados-sample-4f8k-29qd-x7m1</p><button class="go" data-toast="Key copied">${icon("Copy", 18)}Copy key</button></div>
<p class="lab">This key can read meals and targets. It cannot change anything.</p>
<a class="btn" href="#connections" data-back data-set="y.newkey=1">Finish</a>`,
    css: `.hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:14px}.k{display:grid;gap:14px;padding:22px;border-radius:32px;background:var(--capsule);color:var(--on-primary);margin-bottom:14px}.k small{font:600 14px/1 var(--text);color:var(--on-primary-muted)}.k p{font:600 24px/1.3 var(--text);overflow-wrap:anywhere}.btn{margin-top:18px}`,
  };

  const files = [["meals", "Meals", "Every meal you logged", "48 KB"], ["days", "Daily progress", "Your totals for each day", "6 KB"]];
  S.export = {
    html: `<div class="top">${back("account")}</div>
<h1 class="t1">Download your data</h1><p class="soft say">Two spreadsheet files you can open anywhere.</p>
${files.map(([k, n, d, size]) => `<section><p class="sz"><b>${size.split(" ")[0]}</b> KB</p><h2 class="t3">${n}</h2><p class="soft">${d}, as CSV</p><button class="btn" data-if="!y.dl_${k}" data-set="y.dl_${k}=1" data-toast="${n} downloaded">${icon("Download", 20)}Download ${n.toLowerCase()}</button><button class="btn soft" data-if="y.dl_${k}" data-toast="Downloaded again">${icon("Check", 20)}Downloaded</button></section>`).join("")}
<a class="link" href="#error">My download did not start</a><div class="foot"></div>`,
    css: `.say{margin:12px 0 4px!important}section{padding:20px 0 24px;border-bottom:3px solid var(--primary)}.sz{font:500 14px/1 var(--text);color:var(--soft)}.sz b{font:300 96px/1 var(--text);letter-spacing:-.05em;color:var(--fg);margin-right:4px}h2{margin:6px 0 2px!important}.btn{width:100%;margin-top:14px}.link{margin-top:10px;align-self:flex-start}`,
  };

  const procs = [["Supabase", "Stores your account, logs, plans and settings.", "all"], ["Vercel", "Runs the app's servers.", "all"], ["Google Gemini", "Reads coach messages, meals you describe, voice notes, photos and plan documents, and writes the weekly review.", "ai"], ["OpenRouter", "Reads meals you describe, meal and label photos and plan documents, and can answer the coach. It passes each request to the model it names.", "ai"], ["TypeSafe (Jev)", "Sorts short text: what a message asks for, your likes and dislikes, food facts, the order of ideas, and whether a reply matches what it did.", "ai"], ["USDA FoodData Central", "Receives the barcode number when you scan a product.", "use"], ["Open Food Facts", "Receives the barcode number when you scan a product.", "use"], ["OpenStreetMap", "Gets the area you type and rounded coordinates through our server. Map tiles load from it, so it sees your IP address and the map area you view.", "use"], ["Oura", "Only if you connect it. The app reads your sleep and activity from your Oura account.", "use"]];
  S.processors = {
    html: `<div class="top">${back("account")}<a class="chip" href="#privacy">Privacy</a></div>
<h1 class="t2">Who handles your data</h1>
<div class="strip">${[["all", "Always"], ["ai", "AI reading"], ["use", "Only if you use it"]].map(([t, l]) => `<button class="chip" data-tag="proc:${t}" aria-pressed="false">${l}</button>`).join("")}</div>
<ul data-list="proc">${procs.map(([n, what, t]) => `<li data-tags="${t}"><h2>${n}</h2><p>${what}</p></li>`).join("")}</ul><div class="foot"></div>`,
    css: `h1{margin-bottom:14px!important}ul{margin-top:8px!important}li{padding:22px 0;border-bottom:1px solid var(--border)}h2{font:600 32px/1.05 var(--text);letter-spacing:-.035em;margin-bottom:8px!important}li p{color:var(--soft)}`,
  };

  S.feedback = {
    tone: "grey",
    html: `<div class="top">${back("account")}</div>
<div class="paper" data-if="!y.mailed"><h1 class="t2">Dear JADOS team,</h1><textarea data-key="y.letter" aria-label="Your feedback" placeholder="What worked, what did not, what you wish it did."></textarea>
<div class="inc"><span>Include the screen I was on</span><button class="sw" data-toggle="y.screen" data-on="y.screen" aria-label="Include the screen I was on"></button></div></div>
<div class="paper done" data-if="y.mailed">${icon("MailCheck", 48)}<h1 class="t2">Sent. Thank you.</h1><p>Your note is saved with your account so we can reply.</p></div>
<div class="foot"><button class="btn" data-if="!y.mailed & y.letter" data-set="y.mailed=1">Send note</button><p class="lab hint" data-if="!y.mailed & !y.letter">Write a few words to send it.</p>
<a class="btn" data-if="y.mailed" href="#account" data-back data-set="y.mailed=;y.letter=">Go to account</a></div>`,
    css: `.paper{background:var(--background);border-radius:12px;padding:28px 22px 14px;box-shadow:0 18px 40px -24px rgb(11 11 12/.35)}textarea{display:block;width:100%;height:300px;margin-top:16px;padding:0;border:0;background:none;resize:none;font:400 20px/1.6 var(--text);color:inherit;outline:0}textarea::placeholder{color:var(--text-muted);opacity:1}.inc{display:flex;justify-content:space-between;align-items:center;gap:12px;border-top:1px solid var(--border);padding-top:10px;font:500 14px/1.3 var(--text)}.done{display:grid;gap:14px;padding:48px 24px}.hint{text-align:center;min-height:56px;display:grid;place-items:center}.foot .btn{width:calc(100% - 16px)}`,
  };

  S.delete = {
    html: `<div class="top">${back("account")}</div>
<h1 class="t1">Delete your account</h1><p class="say">All of this goes, for good.</p>
<ol><li>${icon("X", 22)}Every meal, water and weight log, and your notes</li><li>${icon("X", 22)}Your foods, food rules, recipes, plans and shopping lists</li><li>${icon("X", 22)}Coach chats, photos and voice recordings</li><li>${icon("X", 22)}Your profile, targets, health connections and settings, and feedback you sent</li></ol>
<p class="lab">Backup copies of the database, photos and voice notes are not edited, so your data can stay in them.</p>
<a class="link" href="#export">Download my data first</a>
<div class="code" data-if="y.ask_del"><p class="t4">Enter the 6-digit code we emailed you</p><input class="in" data-key="y.delcode" inputmode="numeric" maxlength="6" aria-label="6-digit code" placeholder="000000"></div>
<div class="foot"><button class="btn bad" data-if="!y.ask_del" data-set="y.ask_del=1">Delete account</button><a class="btn kill" data-if="y.ask_del & y.delcode" href="#sign-in" data-set="y.ask_del=;y.delcode=" data-toast="Account deleted">Delete forever</a><a class="btn soft" data-if="y.ask_del" href="#account" data-back data-set="y.ask_del=;y.delcode=">Keep my account</a></div>`,
    css: `.say{margin:12px 0 10px!important}ol li{padding:14px 0;border-top:1px solid var(--border);font:600 20px/1.3 var(--text);letter-spacing:-.02em;display:flex;gap:14px}ol li svg{flex:none;color:var(--danger);margin-top:2px}ol+p{padding-top:14px;border-top:1px solid var(--border)}.link{margin-top:8px;align-self:flex-start}.code{display:grid;gap:10px;margin-top:12px}.code input{text-align:center;font:600 28px/1 var(--text);letter-spacing:.3em}.foot .btn{width:calc(100% - 16px)}.kill{background:var(--danger)}`,
  };

  const qa = [["Where are my meals kept?", "With your account. The companies that run the app handle them. The list is one tap below."], ["Is my data used to train AI?", "Requests through OpenRouter ask to go only to providers that do not train on them or keep a copy. Messages with your health notes can go to Google Gemini on a paid plan, with request logs turned off."], ["Does it work offline?", "Yes. Some of your data, such as your meals, is also kept on your phone."], ["What about health questions?", "When the coach spots a medical question, it points you to your doctor and does not send it to an AI model. It can miss some."], ["What is sent when it crashes?", "An error code, the screen and the app version. No account details."]];
  S.privacy = {
    html: `<div class="top">${back("account")}<span class="chip">Test version</span></div>
<h1 class="t1">Privacy</h1>
<ul>${qa.map(([q, a], i) => `<li><button data-toggle="y.q${i}" data-on="y.q${i}">${q}<span data-if="!y.q${i}">${icon("Plus", 22)}</span><span data-if="y.q${i}">${icon("Minus", 22)}</span></button><p data-if="y.q${i}">${a}</p></li>`).join("")}</ul>
<p class="lab">This page is not a legal agreement, and it may change.</p>
<a class="link" href="#not-found">Open the old privacy link</a>
<div class="foot"><a class="btn" href="#processors">See who handles your data</a></div>`,
    css: `h1{margin-bottom:12px!important}ul li{border-bottom:1px solid var(--border)}li button{display:flex;justify-content:space-between;align-items:center;gap:16px;width:100%;min-height:72px;text-align:left;font:600 20px/1.25 var(--text);letter-spacing:-.02em}li button span{flex:none;display:flex}li p{padding-bottom:18px!important;color:var(--soft)}ul{margin-bottom:14px!important}.link{margin-top:6px;align-self:flex-start}`,
  };

  S["sign-out"] = {
    over: "account",
    html: `<h1 class="t2">Sign out?</h1>
<p class="big">Your meals stay on this phone and come back when you sign in again.</p>
<a class="btn" href="#sign-in">Sign out</a><button class="btn soft" data-close>Stay signed in</button>`,
    css: `.big{margin:14px 0 26px!important;font:300 32px/1.25 var(--text);letter-spacing:-.03em}.btn+.btn{margin-top:8px;width:100%}`,
  };

  return S;
};
