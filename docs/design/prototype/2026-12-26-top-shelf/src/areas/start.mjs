// Sign-in, the whole first setup, and the offline, loading, error and not-found states.
// Every setup step has its own layout. The only shared piece is the quiet "n of 12" row with its way back.
const wipeCode = `s.n=0;${[0, 1, 2, 3, 4, 5].map((i) => `s.c${i}=`).join(";")}`;

export const state = {
  "s.n": "0", "s.age": "31", "s.ft": "5", "s.in": "8", "s.lb": "165", "s.goal": "lose", "s.pace": "steady",
  "s.d0": "1", "s.d2": "1", "s.d4": "1", "s.d6": "1", "s.nd": "4", "s.move": "some",
  "s.wake": "6:30 AM", "s.tr": "5:30 PM", "s.bed": "10:30 PM", "s.meals": "5",
  "s.q": "0", "s.na": "0", "s.ns": "0", "s.nc": "0", "s.nf": "0",
};

export default ({ icon, photo, cut, pet, vis, ib }) => {
  const S = {};
  const step = (back, n) => `<div class="top">${ib(back, "ArrowLeft", "Back", "data-back")}<p class="lab">${n} of 12</p></div>`;
  // A switch that also keeps a running count: one button for off, one for on.
  const tog = (key, count, cls, inner, max) => `<button class="${cls}" data-if="!${key}${max ? ` & ${count}!=${max}` : ""}" data-set="${key}=1" data-step="${count}" aria-pressed="false">${inner}</button>${max ? `<button class="${cls}" data-if="!${key} & ${count}=${max}" data-toast="Pick up to ${max}" aria-pressed="false">${inner}</button>` : ""}<button class="${cls}" data-if="${key}" data-set="${key}=" data-step="${count}" data-by="-1" data-min="0" aria-pressed="true">${inner}</button>`;

  // ---------- sign in ----------
  S["sign-in"] = {
    html: `<div class="hero">${photo("balanced-plate", "A plate of grilled chicken, rice and roast vegetables")}<b aria-hidden="true">JADOS</b></div>
<h1 class="t2">Know what to eat today</h1>
<input class="in" type="email" inputmode="email" autocomplete="off" data-key="s.email" placeholder="you@example.com" aria-label="Email">
<a class="btn" href="#sign-in-code" data-set="${wipeCode}">Email me a code</a>
<a class="btn soft" href="#today" data-toast="Signed in">Continue with Google</a>
<div class="alt"><a class="link" href="#sign-in-password">Use a password</a><a class="link" href="#sign-up">Create account</a></div>`,
    css: `.hero{container-type:inline-size;display:flex;flex-direction:column;margin:calc(var(--top)*-1) -16px 20px;flex:1 0 300px!important;overflow:hidden;border-radius:0 0 32px 32px;background:var(--capsule)}.hero img{order:2;flex:1 1 0;min-height:0;width:100%;object-fit:cover;object-position:50% 62%}
.hero b{order:1;padding:var(--top) 0 12px;text-align:center;font:700 29cqw/1 var(--text);letter-spacing:-.055em;color:var(--on-primary)}
h1{margin-bottom:14px!important}.in{margin-bottom:8px}.btn{margin-bottom:8px}.alt{display:flex;justify-content:space-between;gap:8px;padding:0 8px 8px}`,
  };

  const pad = (i) => `<div class="pad" data-if="s.n=${i}">${["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "back"].map((k) => {
    if (!k) return "<span></span>";
    if (k === "back") return `<button aria-label="Delete a digit" data-set="s.c${Math.max(0, i - 1)}=;s.n=${Math.max(0, i - 1)}">${icon("Delete", 28)}</button>`;
    return i === 5 ? `<a href="#today" data-set="s.c5=${k};s.n=6" data-toast="Signed in">${k}</a>` : `<button data-set="s.c${i}=${k};s.n=${i + 1}">${k}</button>`;
  }).join("")}</div>`;
  S["sign-in-code"] = {
    html: `<div class="top">${ib("sign-in", "ArrowLeft", "Back", "data-back")}</div><h1 class="t1">Check your email</h1>
<p class="soft to">Enter the six digits we sent to <b data-text="s.email" data-or="you@example.com">you@example.com</b></p>
<div class="boxes" role="status" aria-label="Your code">${[0, 1, 2, 3, 4, 5].map((i) => `<span class="now" data-if="s.n=${i}"><b data-text="s.c${i}"></b></span><span data-if="s.n!=${i}"><b data-text="s.c${i}"></b></span>`).join("")}</div>
<button class="link" data-set="${wipeCode}" data-toast="New code sent">Send a new code</button>
<div class="keys">${[0, 1, 2, 3, 4, 5].map(pad).join("")}<div data-if="s.n=6"><a class="btn" href="#today">Go to Today</a><button class="link" data-set="${wipeCode}">Type the code again</button></div></div>`,
    css: `.to{margin:14px 0 28px!important}.to b{display:block;color:var(--text-primary);overflow-wrap:anywhere}.boxes{display:grid;grid-template-columns:repeat(6,1fr);gap:6px;margin-bottom:8px}.boxes span{display:grid;place-items:center;height:68px;border-radius:12px;background:var(--surface);border:3px solid transparent}.boxes .now{border-color:var(--primary);background:var(--background)}.boxes b{font:500 28px/1 var(--text)}
.link{align-self:center}.keys{margin-top:auto!important;padding:8px 0 calc(8px + var(--low))}.pad{display:grid;grid-template-columns:repeat(3,1fr)}.pad>button,.pad>a{display:grid;place-items:center;text-align:center;height:68px;border-radius:20px;font:300 40px/1 var(--text)}.pad>:active{background:var(--surface)}.keys .btn{margin-bottom:8px}.keys .link{display:flex;justify-content:center;width:100%}`,
  };

  S["sign-in-password"] = {
    html: `<div class="top">${ib("sign-in", "ArrowLeft", "Back", "data-back")}</div><h1 class="t1">Use your password</h1>
<div class="two"><label>Email<input type="email" autocomplete="off" data-key="s.email" placeholder="you@example.com"></label><label>Password<input type="password" autocomplete="off" placeholder="Your password"></label></div>
<a class="btn" href="#today" data-toast="Signed in">Sign in</a>
<div class="foot"><a class="btn soft" href="#sign-in-code" data-set="${wipeCode}">Email me a code instead</a></div>`,
    css: `h1{margin:24px 0 40px!important;max-width:300px}.two{border:2px solid var(--primary);border-radius:32px;margin-bottom:16px}.two label{display:block;padding:18px 24px;font:500 14px/1.2 var(--text);color:var(--soft)}.two label+label{border-top:2px solid var(--primary)}.two input{display:block;width:100%;height:44px;border:0;padding:0;background:none;font:600 20px/1.2 var(--text);color:var(--text-primary)}.two input::placeholder{color:var(--text-muted);font-weight:400}.two label:focus-within{color:var(--text-primary);font-weight:700}`,
  };

  S["sign-up"] = {
    html: `<div class="table"><div class="top">${ib("sign-in", "ArrowLeft", "Back", "data-back")}</div><div class="spread">${["salmon-wild-sockeye-cooked", "avocado", "blueberries", "egg-whole-large", "broccoli-cooked", "whole-wheat-bread", "banana", "chicken-breast-roasted", "sweet-potato-baked"].map((c, i) => cut(c, i ? "" : "Salmon, avocado, berries, eggs and other foods", `f${i}`)).join("")}</div></div>
<h1 class="t2">Create your account</h1>
<input class="in" type="email" inputmode="email" autocomplete="off" data-key="s.email" placeholder="you@example.com" aria-label="Email">
<a class="btn" href="#ob-start">Create account</a>
<a class="btn soft" href="#ob-start">Continue with Google</a>
<p class="lab legal">By creating an account you accept how this test version handles your data. <a href="#privacy">Read privacy</a></p>`,
    css: `.table{display:flex;flex-direction:column;flex:1 0 270px!important;margin:calc(var(--top)*-1) -16px 24px;padding:var(--top) 16px 16px;background:var(--surface);border-radius:0 0 32px 32px}.table .top{margin-bottom:0!important}.table .ib{background:var(--background)}
.spread{flex:1;display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);place-items:center;min-height:200px}.spread img{width:104%;max-height:104px;object-fit:contain;filter:drop-shadow(0 12px 12px rgb(11 11 12/.2))}.spread .f1,.spread .f4,.spread .f7{translate:0 14px}.spread .f4{width:116%;max-height:118px}
h1{margin-bottom:14px!important}.in,.btn{margin-bottom:8px}.legal{text-align:center;padding:0 8px 8px!important}.legal a{display:inline-flex;align-items:center;min-height:44px;text-decoration:underline;color:var(--text-primary)}`,
  };

  // ---------- setup ----------
  const shelf = (...list) => `<div class="sh">${list.map(([c, n]) => cut(c, n)).join("")}</div>`;
  S["ob-start"] = {
    html: `<div class="top">${ib("sign-up", "ArrowLeft", "Back", "data-back")}<a class="link" href="#sign-in">Sign in instead</a></div>
<h1>A plan for every plate</h1><p class="soft say">Tell us about you once. We work out what to eat and when.</p>
<div class="shelves">${shelf(["salmon-wild-sockeye-cooked", "Salmon"], ["sweet-potato-baked", "Sweet potato"], ["broccoli-cooked", "Broccoli"])}${shelf(["egg-whole-large", "Eggs"], ["avocado", "Avocado"], ["banana", "Banana"])}${shelf(["chicken-breast-roasted", "Chicken"], ["white-rice-cooked", "Rice"], ["blueberries", "Blueberries"])}</div>
<div class="foot"><a class="btn" href="#ob-guide">Get started</a></div>`,
    css: `h1{font:600 56px/.96 var(--text);letter-spacing:-.045em;text-wrap:balance}.say{margin:14px 0 0!important;max-width:300px}
.shelves{flex:1!important;display:flex;flex-direction:column;justify-content:space-evenly;min-height:330px;margin:8px -16px 0}.sh{display:flex;align-items:flex-end;justify-content:space-around;height:104px;padding:0 12px;border-bottom:14px solid var(--surface);box-shadow:0 10px 16px -12px rgb(11 11 12/.3)}.sh img{width:31%;height:100px;object-fit:contain;object-position:bottom;filter:drop-shadow(0 8px 6px rgb(11 11 12/.22))}`,
  };

  S["ob-guide"] = {
    tone: "grey",
    html: `<div class="top">${ib("ob-start", "ArrowLeft", "Back", "data-back")}</div>
<div class="hello">${pet("hero/sprout-wave", "Dash waving")}<h1 class="t1">Hi, I'm Dash</h1></div>
<p class="soft">Four things and your plan is ready. It takes about three minutes.</p>
<ol>${[["You", "Age, size and your goal"], ["Your week", "Workouts and meal times"], ["Food rules", "Allergies and health"], ["Taste", "Foods and cooking you like"]].map(([t, d], i) => `<li><b class="n2">${i + 1}</b><span><strong class="t3">${t}</strong><small>${d}</small></span></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#ob-facts">Start with me</a></div>`,
    css: `.hello{display:grid;justify-items:start}.hello img{width:190px;height:190px;object-fit:contain;margin:-20px 0 0 -18px}h1{margin:4px 0 8px!important}ol{margin-top:20px!important;background:var(--background);border-radius:32px;padding:4px 20px!important}li{display:grid;grid-template-columns:44px 1fr;gap:12px;align-items:center;min-height:82px}li+li{border-top:1px solid var(--border)}li b{text-align:center}strong{display:block}small{font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  const col = (key, unit, label, min, max) => `<div class="c"><button aria-label="More ${label}" data-step="${key}" data-max="${max}">${icon("Plus", 24)}</button><p><b class="n2" data-text="${key}"></b><small>${unit}</small></p><button aria-label="Less ${label}" data-step="${key}" data-by="-1" data-min="${min}">${icon("Minus", 24)}</button></div>`;
  const teen = [13, 14, 15, 16, 17];
  S["ob-facts"] = {
    html: `${step("ob-guide", 1)}<h1 class="t2">About you</h1>
<div class="heads"><p class="lab h">Height</p><p class="lab">Weight</p></div>
<div class="cols">${col("s.ft", "feet", "feet", 3, 7)}${col("s.in", "inches", "inches", 0, 11)}${col("s.lb", "pounds", "pounds", 70, 500)}</div>
<div class="age"><span class="t4">Age</span><button aria-label="One year younger" data-step="s.age" data-by="-1" data-min="13">${icon("Minus", 22)}</button><b class="n3" data-text="s.age"></b><button aria-label="One year older" data-step="s.age" data-max="99">${icon("Plus", 22)}</button></div>
<p class="lab q">For the calorie math: are you male or female?</p>
<div class="sex">${[["female", "Female"], ["male", "Male"], ["unspecified", "Prefer not to say"]].map(([v, l]) => `<button class="chip" data-set="s.sex=${v}" data-on="s.sex=${v}">${l}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#ob-goal" data-if="${teen.map((a) => `s.age!=${a}`).join(" & ")}">Set my goal</a>${teen.map((a) => `<a class="btn" href="#ob-minor" data-if="s.age=${a}">Continue</a>`).join("")}</div>`,
    css: `.heads{display:grid;grid-template-columns:2fr 1.25fr;gap:8px;margin:20px 0 8px}.h{text-align:left}.cols{display:grid;grid-template-columns:1fr 1fr 1.25fr;gap:8px}.c{display:flex;flex-direction:column;align-items:stretch;background:var(--surface);border-radius:32px;padding:6px}.c button{display:grid;place-items:center;height:56px;border-radius:99px;background:var(--background)}.c p{text-align:center;padding:14px 0!important}.c b{display:block;font-size:56px}.c small{font:500 14px/1.3 var(--text);color:var(--soft)}
.age{display:flex;align-items:center;gap:8px;margin-top:16px;border-block:1px solid var(--border);padding:10px 0}.age span{margin-right:auto}.age b{min-width:60px;text-align:center}.age button{width:48px;height:48px;display:grid;place-items:center;border-radius:99px;background:var(--surface)}.q{margin:16px 0 8px!important}.sex{display:flex;flex-wrap:wrap;gap:8px}`,
  };

  S["ob-minor"] = {
    tone: "ice",
    html: `<div class="top">${ib("ob-facts", "ArrowLeft", "Back", "data-back")}</div>
<div class="mid">${pet("hero/sprout-content", "Dash smiling")}<h1 class="t1">JADOS is for adults</h1><p>You need to be 18 or older to get a food plan here.</p><p>A parent, caregiver or doctor can help you work out what to eat.</p></div>
<div class="foot"><a class="btn" href="#sign-in">Sign out</a><a class="btn white" href="#ob-facts" data-back>Fix my age</a></div>`,
    css: `.mid{margin:auto 0!important;display:grid;justify-items:center;text-align:center;gap:14px}.mid img{width:180px;height:180px;object-fit:contain}.mid p{max-width:290px}`,
  };

  const goals = [["lose", "Lose weight", "Eat a bit less than you burn."], ["gain", "Build muscle", "Eat a bit more and train."], ["recomp", "Lose fat, build muscle", "Same weight, more strength."], ["keep", "Keep my weight", "Eat about what you burn."]];
  S["ob-goal"] = {
    html: `${step("ob-facts", 2)}<h1 class="lab">What are you after?</h1>
<div class="goals">${goals.map(([k, l, d]) => `<button data-set="s.goal=${k}" data-on="s.goal=${k}"><b>${l}</b><small>${d}</small></button>`).join("")}</div>
<div class="foot"><a class="btn" href="#ob-pace" data-if="s.goal=lose">Choose a pace</a><a class="btn" href="#ob-pace" data-if="s.goal=gain">Choose a pace</a><a class="btn" href="#ob-activity" data-if="s.goal=recomp">Set my week</a><a class="btn" href="#ob-activity" data-if="s.goal=keep">Set my week</a></div>`,
    css: `.goals{flex:1!important;display:grid;grid-auto-rows:minmax(124px,1fr);gap:4px;margin:8px -8px 0}.goals button{display:flex;flex-direction:column;justify-content:center;padding:12px 20px;border-bottom:1px solid var(--border)}b{display:block;font:600 40px/1 var(--text);letter-spacing:-.04em;text-wrap:balance}small{display:block;margin-top:8px;font:500 14px/1.3 var(--text);color:var(--soft)}[aria-pressed=true]{background:var(--primary);color:var(--on-primary);border-radius:32px;border-color:transparent}[aria-pressed=true] small{color:var(--on-primary-muted)}`,
  };

  const lb = { lose: [["0.5", "2,420", "20"], ["1.0", "2,195", "10"], ["1.5", "1,970", "7"]], gain: [["0.25", "2,820", "20"], ["0.5", "2,945", "10"], ["0.75", "3,070", "7"]] };
  const names = [["gentle", "Gentle"], ["steady", "Steady"], ["faster", "Faster"]];
  const by = (i, k) => `<span data-if="s.goal=gain">${lb.gain[i][k]}</span><span data-if="s.goal!=gain">${lb.lose[i][k]}</span>`;
  S["ob-pace"] = {
    html: `${step("ob-goal", 3)}<h1 class="t1">Choose a pace</h1>
<p class="soft say"><span data-if="s.goal=gain">How fast do you want to gain?</span><span data-if="s.goal!=gain">How fast do you want to lose?</span></p>
<div class="tb"><div class="rl" aria-hidden="true"><span></span><span>lb a week</span><span>kcal a day</span><span>weeks for 10 lb</span><span>Feels</span></div>
${names.map(([k, l], i) => `<button data-set="s.pace=${k}" data-on="s.pace=${k}" aria-label="${l} pace"><strong>${l}</strong><b>${by(i, 0)}</b><b>${by(i, 1)}</b><b>${by(i, 2)}</b><small>${["Easy to keep", "A good middle", "Takes effort"][i]}</small></button>`).join("")}</div>
<p class="lab note">These are estimates. We check them against your real weight as you go.</p>
<div class="foot"><a class="btn" href="#ob-activity">Set my week</a></div>`,
    css: `.say{margin:10px 0 24px!important}.tb{display:grid;grid-template-columns:64px repeat(3,1fr);gap:4px}.rl,.tb button{display:grid;grid-template-rows:56px 72px 72px 72px 72px;align-items:center;justify-items:center;text-align:center}.rl{justify-items:start;text-align:left;font:500 12px/1.25 var(--text);color:var(--soft)}.rl span,.tb button>*{align-self:stretch;justify-self:stretch;display:grid;align-content:center;border-top:1px solid var(--border)}.rl span:first-child,.tb strong{border-top:0!important}
.tb button{border-radius:20px;background:var(--surface);padding:0 6px}.tb strong{font:600 16px/1 var(--text)}.tb b{font:300 24px/1 var(--text);letter-spacing:-.03em}.tb small{font:500 12px/1.25 var(--text)}.tb [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.tb [aria-pressed=true]>*{border-color:var(--track)}.note{margin:18px 0 0!important}`,
  };

  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const moves = [["sit", "Mostly sitting"], ["some", "On my feet some"], ["most", "On my feet most of the day"], ["hard", "Hard physical work"]];
  S["ob-activity"] = {
    html: `${step("ob-pace", 4)}<h1 class="t2">How much do you move?</h1><p class="soft say">Tap the days you usually work out.</p>
<div class="wk">${days.map((d, i) => `<div>${tog(`s.d${i}`, "s.nd", "d", `<span>${d[0]}</span><small>${d}</small>`)}</div>`).join("")}</div>
<p class="sum"><b class="n2" data-text="s.nd"></b><span>workout days a week</span><button class="link" data-set="${[0, 1, 2, 3, 4, 5, 6].map((i) => `s.d${i}=`).join(";")};s.nd=0">None right now</button></p>
<h2 class="lab">On a normal day, outside workouts</h2>
<div class="mv">${moves.map(([k, l]) => `<button data-set="s.move=${k}" data-on="s.move=${k}">${l}${icon("Check", 20)}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#ob-day">Plan my day</a></div>`,
    css: `.say{margin:8px 0 18px!important}.wk{display:grid;grid-template-columns:repeat(7,1fr);margin:0 -12px}.wk>div{min-width:0}.d{display:flex;flex-direction:column;align-items:center;justify-content:space-between;width:100%;border:2px solid var(--background);height:132px;padding:16px 0 10px;border-radius:99px;background:var(--surface);text-align:center}.d span{font:600 20px/1 var(--text)}.d small{font:500 12px/1 var(--text);color:var(--soft)}.d[aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.d[aria-pressed=true] small{color:var(--on-primary-muted)}
.sum{display:flex;align-items:center;gap:12px;margin:14px 0 18px!important}.sum span{font:500 14px/1.25 var(--text);color:var(--soft);max-width:90px}.sum .link{margin-left:auto;font-size:14px}h2{margin-bottom:4px!important}.mv button{display:flex;justify-content:space-between;align-items:center;width:100%;min-height:64px;border-top:1px solid var(--border);font:600 16px/1.2 var(--text)}.mv svg{visibility:hidden}.mv [aria-pressed=true] svg{visibility:visible}.mv [aria-pressed=false]{color:var(--text-muted)}`,
  };

  const point = (key, label, times) => `<li><p class="lab">${label}</p><b class="n3" data-text="${key}"></b><div>${times.map(([v, l]) => `<button class="chip" data-set="${key}=${v}" data-on="${key}=${v}" aria-label="${label} at ${v}">${l}</button>`).join("")}</div></li>`;
  S["ob-day"] = {
    html: `${step("ob-activity", 5)}<h1 class="t2">Your day</h1>
<ol>${point("s.wake", "Wake up", [["5:30 AM", "5:30"], ["6:30 AM", "6:30"], ["7:30 AM", "7:30"]])}${point("s.tr", "Work out", [["7:00 AM", "7 AM"], ["12:00 PM", "Noon"], ["5:30 PM", "5:30 PM"]])}${point("s.bed", "Sleep", [["9:30 PM", "9:30"], ["10:30 PM", "10:30"], ["11:30 PM", "11:30"]])}</ol>
<div class="meals"><span><strong>Meals a day</strong><small>Snacks count too</small></span><button aria-label="One meal less" data-step="s.meals" data-by="-1" data-min="2">${icon("Minus", 22)}</button><b class="n3" data-text="s.meals"></b><button aria-label="One meal more" data-step="s.meals" data-max="6">${icon("Plus", 22)}</button></div>
<div class="foot"><a class="btn" href="#ob-rules">Add food rules</a></div>`,
    css: `ol{margin:22px 0 0!important}li{position:relative;padding:0 0 22px 36px!important}li:before{content:"";position:absolute;left:7px;top:4px;width:16px;height:16px;border-radius:99px;background:var(--primary)}li:after{content:"";position:absolute;left:13px;top:20px;bottom:-4px;width:4px;background:var(--primary)}li:last-child:after{display:none}li b{display:block;margin:2px 0 8px}li div{display:flex;flex-wrap:wrap;gap:6px}
.meals{display:flex;align-items:center;gap:8px;border-radius:32px;background:var(--surface);padding:12px 12px 12px 20px}.meals span{margin-right:auto}.meals strong{display:block;font:600 16px/1.3 var(--text)}.meals small{font:500 14px/1.3 var(--text);color:var(--soft)}.meals b{min-width:32px;text-align:center}.meals button{width:48px;height:48px;border-radius:99px;background:var(--background);display:grid;place-items:center}`,
  };

  const allergens = ["Milk", "Eggs", "Fish", "Shellfish", "Peanuts", "Tree nuts", "Wheat", "Soy", "Sesame"];
  S["ob-rules"] = {
    html: `${step("ob-day", 6)}<h1 class="t2">Anything you can't eat?</h1><p class="soft say">Tap your allergies. We keep them out of every plan.</p>
<div class="al">${allergens.map((a, i) => `<div>${tog(`s.a${i}`, "s.na", "t", `<span>${a}</span>${icon("Ban", 22)}`)}</div>`).join("")}<div><button class="t none" data-set="${allergens.map((_, i) => `s.a${i}=`).join(";")};s.na=0" data-on="s.na=0"><span>None</span>${icon("Check", 22)}</button></div></div>
<h2 class="lab">How you eat</h2><div class="strip">${["Vegetarian", "Vegan", "Pescatarian", "Halal", "Kosher", "No pork", "No beef"].map((w, i) => `<button class="chip" data-toggle="s.w${i}" data-on="s.w${i}">${w}</button>`).join("")}</div>
<p class="lab note">Always check labels yourself. JADOS can't see cross-contact.</p>
<div class="foot"><a class="btn" href="#ob-safety">Answer health questions</a></div>`,
    css: `.say{margin:8px 0 18px!important}.al{display:grid;grid-template-columns:1fr 1fr;gap:8px}.t{display:flex;align-items:center;justify-content:space-between;width:100%;height:68px;padding:0 18px;border-radius:20px;background:var(--surface);font:600 20px/1.15 var(--text);letter-spacing:-.02em}.t svg{opacity:0}.t[aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.t[aria-pressed=true] svg{opacity:1}.none{background:var(--background);box-shadow:inset 0 0 0 2px var(--border)}.none[aria-pressed=true]{box-shadow:none}
h2{margin:20px 0 8px!important}.note{margin:14px 0 0!important}`,
  };

  const qs = [["Are you pregnant or breastfeeding?", "Or trying to get pregnant."], ["Do you take medicine that affects food?", "Like warfarin, insulin, a GLP-1 or thyroid medicine."], ["Do you have a health condition?", "One that changes what you should eat."], ["Has a clinician set your diet?", "A doctor or dietitian gave you rules."]];
  S["ob-safety"] = {
    html: `${step("ob-rules", 7)}<h1 class="lab">A few health questions</h1>
${qs.map(([q, d], i) => `<section data-if="s.q=${i}"><p class="lab">Question ${i + 1} of 4</p><h2>${q}</h2><p class="soft">${d}</p>
<div class="yn">${["Yes", "No"].map((a) => i === 3 ? `<a href="#ob-skip" data-set="s.h${i}=${a === "Yes" ? "1" : ""};s.q=4">${a}</a>` : `<button data-set="s.h${i}=${a === "Yes" ? "1" : ""};s.q=${i + 1}">${a}</button>`).join("")}</div>
${i ? `<button class="link" data-set="s.q=${i - 1}">Go back one question</button>` : `<p class="lab why">We only use this to keep your plan safe.</p>`}</section>`).join("")}
<section data-if="s.q=4"><p class="lab">All four answered</p><h2>Thanks. That's all.</h2><p class="soft">If you said yes to anything, your clinician's advice comes first.</p><div class="yn one"><a href="#ob-skip">Continue</a></div><button class="link" data-set="s.q=0">Answer again</button></section>`,
    css: `section{flex:1!important;display:flex;flex-direction:column;padding-bottom:calc(12px + var(--low))}section>.lab:first-child{margin:28px 0 12px!important}h2{font:600 44px/1.04 var(--text)!important;letter-spacing:-.04em;text-wrap:balance;margin-bottom:16px!important}.yn{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:auto;padding-top:24px}.yn a,.yn button{display:grid;place-items:center;text-align:center;height:148px;border-radius:32px;background:var(--surface);font:600 40px/1 var(--text);letter-spacing:-.04em}.yn>:active{background:var(--primary);color:var(--on-primary)}.yn.one{grid-template-columns:1fr}.link,.why{align-self:center;margin-top:8px!important;min-height:44px;display:flex;align-items:center}`,
  };

  const skips = [["salmon-wild-sockeye-cooked", "Salmon"], ["tuna-canned-in-water-light", "Tuna"], ["tofu-firm", "Tofu"], ["ground-beef-90-10-cooked", "Ground beef"], ["pork-tenderloin-roasted", "Pork"], ["egg-whole-large", "Eggs"], ["avocado", "Avocado"], ["spinach-cooked", "Spinach"], ["broccoli-cooked", "Broccoli"], ["lentils-cooked", "Lentils"], ["banana", "Banana"], ["quinoa-cooked", "Quinoa"]];
  S["ob-skip"] = {
    html: `${step("ob-safety", 8)}<h1 class="t2">Foods to skip</h1><p class="soft say">Tap anything you never want to see.</p>
<ul>${skips.map(([c, n], i) => `<li>${tog(`s.sk${i}`, "s.ns", "f", `${cut(c, "")}<span>${n}</span>`)}</li>`).join("")}</ul>
<div class="foot"><div class="cap"><span><b data-text="s.ns"></b> skipped<small>Change this any time</small></span><a class="go" href="#ob-cuisines">Pick cuisines</a></div></div>`,
    css: `.say{margin:8px 0 10px!important}ul{display:grid;grid-template-columns:repeat(3,1fr);row-gap:6px}.f{display:block;width:100%;padding:6px 0;text-align:center}.f img{width:100%;height:100px;object-fit:contain;filter:drop-shadow(0 10px 8px rgb(11 11 12/.2));transition:opacity .25s,transform .25s}.f span{display:block;margin-top:6px;font:600 14px/1.2 var(--text)}.f[aria-pressed=true] img{opacity:.18;transform:scale(.82);filter:grayscale(1)}.f[aria-pressed=true] span{color:var(--text-muted);text-decoration:line-through;text-decoration-thickness:2px}`,
  };

  const cuisines = [["pasta", "Italian"], ["tacos-burrito", "Mexican"], ["curry", "Indian"], ["sushi-poke", "Japanese"], ["stir-fry", "Chinese"], ["eggs-rice", "Korean"], ["pancakes", "American"], ["salad", "Mediterranean"]];
  const more = ["Southeast Asian", "Caribbean", "African", "European"];
  S["ob-cuisines"] = {
    html: `${step("ob-skip", 9)}<h1 class="t2">What do you like to cook?</h1><p class="soft say">Pick up to 6.</p>
<ul class="g">${cuisines.map(([p, n], i) => `<li>${tog(`s.cu${i}`, "s.nc", "p", `${photo(p, "")}<b>${n}</b><i>${icon("Check", 22)}</i>`, 6)}</li>`).join("")}</ul>
<div class="more">${more.map((n, i) => `<div>${tog(`s.cu${i + 8}`, "s.nc", "chip", n, 6)}</div>`).join("")}</div>
<div class="foot"><a class="btn" href="#ob-foods"><span data-if="s.nc=0">Skip cuisines</span><span data-if="s.nc!=0">Continue with <span data-text="s.nc"></span> picked</span></a></div>`,
    css: `.say{margin:6px 0 14px!important}.g{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:44px;gap:8px}.g li{grid-row:span 3}.g li:nth-child(4n+1),.g li:nth-child(4n){grid-row:span 4}.p{position:relative;display:block;width:100%;height:100%;overflow:hidden;border-radius:20px}.p img{width:100%;height:100%;object-fit:cover}.p b{position:absolute;left:8px;bottom:8px;padding:9px 13px;border-radius:99px;background:var(--background);font:600 14px/1 var(--text)}.p i{position:absolute;right:8px;top:8px;width:36px;height:36px;border-radius:99px;background:var(--primary);color:var(--on-primary);display:none;place-items:center}.p[aria-pressed=true]:after{content:"";position:absolute;inset:0;border-radius:20px;box-shadow:inset 0 0 0 5px var(--primary)}.p[aria-pressed=true] i{display:grid}.p[aria-pressed=true] b{background:var(--primary);color:var(--on-primary)}
.more{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}`,
  };

  // Ids line up with the skip list, so a skipped food leaves these shelves.
  const sk = (name) => skips.findIndex(([, n]) => n === name);
  const likes = [
    ["Protein", [["chicken-breast-roasted", "Chicken"], ["salmon-wild-sockeye-cooked", "Salmon"], ["egg-whole-large", "Eggs"], ["greek-yogurt-plain-nonfat", "Greek yogurt"], ["tofu-firm", "Tofu"], ["turkey-breast-roasted", "Turkey"], ["lentils-cooked", "Lentils"], ["chickpeas-cooked", "Chickpeas"], ["black-beans-cooked", "Black beans"]]],
    ["Carbs", [["white-rice-cooked", "Rice"], ["oatmeal-cooked", "Oats"], ["sweet-potato-baked", "Sweet potato"], ["whole-wheat-bread", "Bread"], ["quinoa-cooked", "Quinoa"], ["banana", "Banana"]]],
    ["Fats and greens", [["avocado", "Avocado"], ["olive-oil", "Olive oil"], ["almonds", "Almonds"], ["broccoli-cooked", "Broccoli"], ["spinach-cooked", "Spinach"], ["peanut-butter", "Peanut butter"]]],
  ];
  // What an allergy or a way of eating takes off the shelves. a0 milk, a1 eggs, a2 fish, a4 peanuts, a5 tree nuts, a6 wheat, a7 soy; w0 vegetarian, w1 vegan, w2 pescatarian.
  const off = { Chicken: ["w0", "w1", "w2"], Turkey: ["w0", "w1", "w2"], Salmon: ["a2", "w0", "w1"], Eggs: ["a1", "w1"], "Greek yogurt": ["a0", "w1"], Tofu: ["a7"], Bread: ["a6"], Almonds: ["a5"], "Peanut butter": ["a4"] };
  const allowed = (n) => [...(sk(n) >= 0 ? [`!s.sk${sk(n)}`] : []), ...(off[n] ?? []).map((k) => `!s.${k}`)].join(" & ");
  // "Pick for me" only takes foods the account can see: meat or beans by the way of eating, then foods no answer can hide.
  const picks = (protein) => {
    const wanted = [...protein, "Rice", "Oats", "Sweet potato", "Olive oil"];
    const keys = likes.flatMap(([, foods], r) => foods.map(([, n], i) => [n, `s.l${r}${i}`]));
    return `${keys.map(([n, k]) => `${k}=${wanted.includes(n) ? "1" : ""}`).join(";")};s.nf=${wanted.length}`;
  };
  const pickFor = [["!s.w0 & !s.w1 & !s.w2", ["Chicken", "Turkey"]], ["s.w0", ["Chickpeas", "Black beans"]], ["s.w1 & !s.w0", ["Chickpeas", "Black beans"]], ["s.w2 & !s.w0 & !s.w1", ["Chickpeas", "Black beans"]]]
    .map(([when, protein]) => `<button data-if="${when}" data-set="${picks(protein)}" data-toast="Picked six for you">Pick for me</button>`).join("");
  S["ob-foods"] = {
    html: `${step("ob-cuisines", 10)}<div class="count"><h1 class="t2">Pick foods you like</h1><p><b class="n1" data-text="s.nf"></b><span>picked</span></p></div>
${likes.map(([group, foods], r) => `<h2 class="lab">${group}</h2><ul class="strip">${foods.map(([c, n], i) => `<li${allowed(n) ? ` data-if="${allowed(n)}"` : ""}>${tog(`s.l${r}${i}`, "s.nf", "f", `${cut(c, "")}<span>${n}</span><i>${icon("Plus", 18)}</i><u>${icon("Check", 18)}</u>`)}</li>`).join("")}</ul>`).join("")}
<div class="foot"><div class="cap">${pickFor}<a class="go" href="#ob-devices">Continue</a></div></div>`,
    css: `.count{display:flex;justify-content:space-between;align-items:flex-end;gap:12px}.count h1{max-width:170px}.count p{text-align:right}.count b{display:block;font-size:88px}.count span{font:500 14px/1 var(--text);color:var(--soft)}h2{margin:12px 0 0!important}.strip{gap:0!important;border-bottom:12px solid var(--surface);padding-top:2px!important}.f{position:relative;display:flex;flex-direction:column;align-items:center;width:108px;padding:4px 0 8px;text-align:center}.f img{width:92px;height:76px;object-fit:contain;filter:drop-shadow(0 9px 7px rgb(11 11 12/.2));transition:transform .2s}.f span{margin-top:6px;font:600 14px/1.2 var(--text);white-space:nowrap}.f i,.f u{position:absolute;right:6px;top:2px;width:30px;height:30px;border-radius:99px;display:grid;place-items:center}.f i{background:var(--surface)}.f u{display:none;background:var(--primary);color:var(--on-primary)}.f[aria-pressed=true] i{display:none}.f[aria-pressed=true] u{display:grid}.f[aria-pressed=true] img{transform:translateY(-4px) scale(1.08)}.cap button{min-height:56px;font:600 16px/1 var(--text)}`,
  };

  const dev = (k, ic, name, what) => `<div class="dv"><button data-toggle="s.${k}" data-on="s.${k}">${icon(ic, 40)}<b>${name}</b><small>${what}</small><em data-if="!s.${k}">Connect ${name}</em><em data-if="s.${k}">${icon("Check", 20)}Connected</em></button></div>`;
  S["ob-devices"] = {
    html: `${step("ob-foods", 11)}<h1 class="t2">Connect a device</h1><p class="soft say">Bring in your workouts and sleep. This is optional.</p>
${dev("apple", "HeartPulse", "Apple Health", "Workouts, steps and sleep")}<p class="or">or both, or neither</p>${dev("oura", "Watch", "Oura", "Sleep and how rested you are")}
<div class="foot"><a class="btn" href="#ob-building" data-if="!s.apple & !s.oura">Skip for now</a><a class="btn" href="#ob-building" data-if="s.apple">Build my plan</a><a class="btn" href="#ob-building" data-if="s.oura & !s.apple">Build my plan</a></div>`,
    css: `.say{margin:8px 0 16px!important}.dv{flex:1!important;display:flex;min-height:190px}.dv button{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start;gap:4px;border-radius:32px;background:var(--surface);padding:20px}.dv button>svg{margin-bottom:auto}.dv b{font:600 28px/1.1 var(--text);letter-spacing:-.03em}.dv small{font:500 14px/1.3 var(--text);color:var(--soft)}.dv em{display:flex;align-items:center;gap:8px;margin-top:12px;min-height:48px;padding:0 20px;border-radius:99px;background:var(--background);font:600 14px/1 var(--text)}.dv [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.dv [aria-pressed=true] small{color:var(--on-primary-muted)}.dv [aria-pressed=true] em{color:var(--text-primary)}.or{text-align:center;padding:8px 0!important;font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  S["ob-building"] = {
    tone: "black",
    html: `<div class="top">${ib("ob-devices", "X", "Stop and go back", "data-back")}</div><span class="clk" data-clock="3" data-then="ob-plan" aria-hidden="true"></span>
<h1 class="t1">Building your plan</h1>
<ul>${["Working out your calories", "Leaving out what you can't eat", "Choosing your first plates"].map((t) => `<li><i>${icon("Check", 24)}</i><span>${t}</span></li>`).join("")}</ul>
<div class="foot"><div class="bar" aria-hidden="true"><i></i></div><a class="link" href="#ob-plan">See my plan now</a></div>`,
    css: `.clk{position:absolute;opacity:0;pointer-events:none}h1{margin:auto 0 40px!important;max-width:280px;font-size:56px}ul{margin-bottom:auto!important}li{display:flex;align-items:center;gap:16px;min-height:84px;border-top:1px solid var(--track);font:600 20px/1.25 var(--text);animation:in .5s both}li i{flex:none;width:44px;height:44px;border-radius:99px;display:grid;place-items:center;background:var(--yellow);color:var(--text-primary);animation:pop .4s both}
li:nth-child(2){animation-delay:.9s}li:nth-child(3){animation-delay:1.8s}li:nth-child(1) i{animation-delay:.8s}li:nth-child(2) i{animation-delay:1.7s}li:nth-child(3) i{animation-delay:2.6s}@keyframes in{from{opacity:.25}}@keyframes pop{from{opacity:0;transform:scale(.3)}}
.foot{text-align:center}.foot .bar{margin:0 8px;background:var(--track)}.foot .bar i{background:var(--yellow);width:100%;transform-origin:left;animation:fill 3.6s linear both}@keyframes fill{from{transform:scaleX(0)}}`,
  };

  // Protein stays put when calories move. Carbs take up the difference.
  const plans = [["s.goal=lose & s.pace=gentle", 2420], ["s.goal=lose & s.pace=steady", 2195], ["s.goal=lose & s.pace=faster", 1970], ["s.goal=gain & s.pace=gentle", 2820], ["s.goal=gain & s.pace=steady", 2945], ["s.goal=gain & s.pace=faster", 3070], ["s.goal=recomp", 2695], ["s.goal=keep", 2695]];
  const day = (rest) => plans.map(([when, k]) => { const kcal = k - (rest ? 200 : 0), f = rest ? 70 : 75, c = Math.round((kcal - 600 - f * 9) / 4); return `<div data-if="${when}"><b>${kcal.toLocaleString("en-US")}</b><small>kcal</small><dl><dt>Protein</dt><dd class="pr">150 g</dd><dt>Carbs</dt><dd class="ca">${c} g</dd><dt>Fat</dt><dd class="fa">${f} g</dd></dl></div>`; }).join("");
  S["ob-plan"] = {
    html: `${step("ob-devices", 12)}<h1 class="t2">Check your plan</h1>
<div class="split"><section class="tr"><h2>Training day</h2>${day(false)}</section><section class="re"><h2>Rest day</h2>${day(true)}</section></div>
<ul class="led"><li><a href="#ob-goal"><span>Goal</span><b>${goals.map(([k, l]) => `<span data-if="s.goal=${k}">${l}</span>`).join("")}${names.map(([k, l]) => `<span data-if="s.goal=lose & s.pace=${k}">, ${l.toLowerCase()}</span><span data-if="s.goal=gain & s.pace=${k}">, ${l.toLowerCase()}</span>`).join("")}</b></a></li>
<li><a href="#ob-activity"><span>Workout days</span><b><span data-text="s.nd"></span> a week</b></a></li><li><a href="#ob-day"><span>Meals</span><b><span data-text="s.meals"></span> a day</b></a></li><li><a href="#ob-rules"><span>Allergies</span><b><span data-text="s.na"></span> left out</b></a></li><li><a href="#ob-skip"><span>Foods skipped</span><b data-text="s.ns"></b></a></li></ul>
${[0, 1, 2, 3].map((i) => `<p class="lab warn" data-if="s.h${i}${[0, 1, 2, 3].slice(0, i).map((j) => ` & !s.h${j}`).join("")}">You answered yes to a health question. Check this plan with your clinician.</p>`).join("")}
<div class="foot"><a class="btn" href="#ob-reveal">Looks right</a></div>`,
    css: `.split{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:16px}.split section{border-radius:32px;padding:18px 16px}.tr{background:var(--capsule);color:var(--on-primary);--soft:var(--on-primary-muted)}.re{background:var(--surface)}h2{font:600 14px/1.2 var(--text)!important;margin-bottom:12px!important}.split b{display:block;font:300 48px/1 var(--text);letter-spacing:-.05em}.split small{font:500 14px/1 var(--text);color:var(--soft)}.split dl{display:grid;grid-template-columns:1fr auto;gap:6px 4px;margin-top:14px;font:500 14px/1.3 var(--text)}dt{color:var(--soft)}.split dd{text-align:right;font-weight:700}.tr .ca{color:var(--carbs)}.tr .fa{color:var(--fat)}
.led{margin-top:14px!important}.led a{display:flex;justify-content:space-between;align-items:center;gap:16px;min-height:48px;border-bottom:1px solid var(--border);font:500 14px/1.3 var(--text)}.led b{text-align:right;font-weight:700;text-decoration:underline;text-underline-offset:4px}.warn{margin-top:12px!important;color:var(--danger)}`,
  };

  // The sample day changes where an answer rules a plate out. Cut-outs stand in where no dish photo is true.
  const only = (when, html) => when.map((w) => html.replace("IF", `data-if="${w}"`)).join("");
  const meat = ["!s.w0 & !s.w1 & !s.w2"], meatless = ["s.w0", "s.w1 & !s.w0", "s.w2 & !s.w0 & !s.w1"];
  const tile = (when, pic, label, name) => only(when, `<li IF>${pic}<small>${label}</small><b>${name}</b></li>`);
  const one = (c, n) => `<span class="vis cuts k1">${cut(c, n)}</span>`;
  const two = (c, d, n) => `<span class="vis cuts k2">${cut(c, n)}${cut(d, "")}</span>`;
  const skipped = (n) => `s.sk${sk(n)}`, kept = (n) => `!s.sk${sk(n)}`;
  const plates = tile([kept("Banana")], vis("oats", ""), "Breakfast", "Oats and berries") + tile([skipped("Banana")], one("oatmeal-cooked", ""), "Breakfast", "Oatmeal")
    + tile(["!s.a0 & !s.w1"], vis("yogurt", ""), "Snack", "Yogurt and fruit") + tile([`s.a0 & ${kept("Banana")}`, `s.w1 & !s.a0 & ${kept("Banana")}`], one("banana", ""), "Snack", "Banana")
    + tile([`s.a0 & ${skipped("Banana")}`, `s.w1 & !s.a0 & ${skipped("Banana")}`], one("blueberries", ""), "Snack", "Blueberries")
    + tile(meat, vis("bowl", ""), "Lunch", "Chicken rice bowl") + tile(meatless.map((w) => `${w} & ${kept("Lentils")}`), two("lentils-cooked", "white-rice-cooked", ""), "Lunch", "Lentil rice bowl")
    + tile(meatless.map((w) => `${w} & ${skipped("Lentils")}`), two("black-beans-cooked", "white-rice-cooked", ""), "Lunch", "Bean rice bowl")
    + tile(["!s.a4 & !s.a5"], vis("nuts", ""), "Snack", "Nuts and dried fruit") + tile(["s.a4", "s.a5 & !s.a4"], one("apple-with-skin", ""), "Snack", "Apple");
  const din = (when, pic, name) => only(when, `<a class="din" href="#today" IF>${pic}<span class="cp"><small>Dinner, 7:00 PM</small><b>${name}</b></span></a>`);
  S["ob-reveal"] = {
    html: `<div class="top">${ib("ob-plan", "ArrowLeft", "Back", "data-back")}<p class="lab">Saturday, December 26</p></div>
<h1 class="t1">Your first day</h1>
<p class="tg"><span data-if="s.d6">A training day. </span><span data-if="!s.d6">A rest day. </span>${plans.map(([when, k]) => `<b data-if="${when} & s.d6">${k.toLocaleString("en-US")} kcal</b><b data-if="${when} & !s.d6">${(k - 200).toLocaleString("en-US")} kcal</b>`).join("")}</p>
${din(meat, vis("turkeyd", "Turkey and roast vegetables"), "Turkey and roast vegetables")}${din(meatless.map((w) => `${w} & !s.a7 & !s.sk${sk("Tofu")}`), vis("tofu", "Crispy tofu and rice"), "Crispy tofu and rice")}${din(meatless.flatMap((w) => [`${w} & s.a7`, `${w} & !s.a7 & s.sk${sk("Tofu")}`]), two("chickpeas-cooked", "white-rice-cooked", "Chickpeas and rice"), "Chickpeas and rice")}
<ul>${plates}</ul>
<div class="foot"><a class="btn" href="#today">Start my first day</a><a class="btn soft" href="#tour">Show me around</a></div>`,
    css: `.tg{margin:8px 0 16px!important;color:var(--soft)}.tg b{color:var(--text-primary)}.din{display:block}.din .vis{height:236px;border-radius:32px}.din .cp{display:block;padding:10px 4px 0}.din .cuts{justify-content:center}.din .cuts img{max-height:190px}li .cuts.k1 img{max-width:86%}li .cuts.k2 img{max-width:52%}.din small,li small{display:block;font:500 12px/1.3 var(--text);color:var(--soft)}.din b{font:600 20px/1.25 var(--text)}ul{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:16px!important}li .vis{aspect-ratio:3/4;border-radius:16px;margin-bottom:6px}li b{display:block;font:600 12px/1.25 var(--text)}`,
  };

  // ---------- states ----------
  S.offline = {
    html: `<div class="top">${ib("today", "X", "Close")}</div>
<span class="ic">${icon("WifiOff", 32)}</span><h1 class="t1">You're offline</h1><p class="soft say">Your plan is on this phone, so most of the day still works.</p>
<h2 class="t3">Works now</h2><ul class="yes">${[["today", "See and tick your meals"], ["log", "Log what you ate"], ["shop", "Use your shopping list"], ["water", "Add water"]].map(([h, t]) => `<li><a href="#${h}">${t}${icon("ArrowRight", 20)}</a></li>`).join("")}</ul>
<h2 class="t3">Waits for a signal</h2><p class="soft">Asking Dash, posting and new recipes. Your changes send themselves later.</p>
<div class="foot"><a class="btn" href="#loading">Try again</a></div>`,
    css: `.ic{width:72px;height:72px;border-radius:99px;background:var(--surface);display:grid;place-items:center}h1{margin:18px 0 10px!important}.say{max-width:310px}h2{margin:28px 0 8px!important}.yes a{display:flex;justify-content:space-between;align-items:center;min-height:54px;border-bottom:1px solid var(--border);font:600 16px/1.2 var(--text)}`,
  };

  S.loading = {
    html: `<div class="top"><h1 class="lab">Loading</h1><a class="ib" href="#today" aria-label="Skip to Today">${icon("X", 22)}</a></div><span class="clk" data-clock="2" data-then="today" aria-hidden="true"></span>
<div class="sk" aria-hidden="true"><i class="big"></i><i class="line"></i><div class="mac"><i></i><i></i><i></i></div><div class="hd"><i></i><i></i></div><i class="ph"></i><i class="line wide"></i></div>
<div class="foot" aria-hidden="true"><div class="sk"><i class="cp"></i><div class="nv"><i></i><i></i><i></i><i></i></div></div></div>`,
    css: `.clk{position:absolute;opacity:0;pointer-events:none}.sk i{display:block;background:var(--surface);border-radius:20px;animation:pulse 1.2s ease-in-out infinite alternate}@keyframes pulse{to{opacity:.45}}.big{height:108px;width:82%}.line{height:18px;width:42%;margin:18px 0}.wide{width:100%}.mac{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.mac i{height:128px;border-radius:32px}.hd{display:flex;justify-content:space-between;margin:28px 0 14px}.hd i{height:22px;width:30%}.ph{height:150px;border-radius:32px!important}.cp{height:72px;border-radius:99px!important}.nv{display:flex;justify-content:space-around;padding:16px 0 6px}.nv i{width:44px;height:36px;border-radius:12px}`,
  };

  S.error = {
    tone: "grey",
    html: `<div class="top">${ib("today", "X", "Close")}</div>
<div class="art">${pet("hero/sprout-droopy", "Dash looking sorry")}</div>
<div class="card"><h1 class="t1">That didn't load</h1><p class="soft">The page took too long to answer. Your meals and logs are safe on this phone.</p><a class="btn" href="#loading">${icon("RotateCw", 20)}Try again</a><a class="btn soft" href="#today">Go to Today</a></div>`,
    css: `.art{flex:1!important;display:grid;place-items:center;min-height:200px}.art img{width:220px;height:220px;object-fit:contain}.card{display:grid;gap:12px;background:var(--background);border-radius:32px 32px 0 0;margin:0 -16px;padding:28px 16px calc(16px + var(--low))}.card p{margin-bottom:8px!important}`,
  };

  S["not-found"] = {
    tone: "black",
    html: `<div class="top">${ib("today", "X", "Close")}${pet("hero/sprout-pointing", "Dash pointing the way")}</div>
<h1 class="t1">Page not found</h1><p class="soft say">You took a wrong turn. Pick a way back.</p>
<ul>${[["today", "Today"], ["shop", "Shop"], ["train", "Train"], ["community", "Community"]].map(([h, t]) => `<li><a href="#${h}">${t}${icon("ArrowRight", 32)}</a></li>`).join("")}</ul>
<div class="foot"><a class="btn white" href="#today">Go to Today</a></div>`,
    css: `.top{height:128px;align-items:flex-start;margin-bottom:8px!important}.top img{width:128px;height:128px;object-fit:contain}.say{margin:10px 0 28px!important}li a{display:flex;justify-content:space-between;align-items:center;min-height:80px;border-top:1px solid var(--track);font:300 40px/1 var(--text);letter-spacing:-.04em}`,
  };

  return S;
};
