// Body, activity, connected apps and daily targets. Targets are one set of values (goal.*): grams and percent both read it.
export const state = {
  "y.bedm": "60", "y.wakem": "540", "y.lastmin": "440", "y.week": "2570", "y.slept": "",
  "y.type": "Walk", "y.min": "30", "y.actmin": "165", "y.added": "", "y.sessions": JSON.stringify([["Wed", "Ride", "50", "Apple Health"], ["Thu", "Walk", "30", "Apple Health"], ["Fri", "Strength", "40", "Logged here"]]),
  "y.auto": "1", "y.mode": "g", "y.ap": "0", "y.ac": "0", "y.af": "0", "y.off": "0", "y.saved": "",
  "y.syncA": "", "y.syncO": "", "y.oura": "1", "y.ask_oura": "", "y.hae": "", "y.step": "1",
};
export default ({ icon, img, ib }) => {
  const S = {};
  const back = (to = "today", i = "ArrowLeft", l = "Back") => ib(to, i, l, "data-back");

  S.body = {
    lead: "Latest weight set at half the screen's width and more",
    html: `<div class="top">${back()}<a class="chip" href="#sources">Connected apps</a></div><h1 class="lab">Body</h1>
<a class="w" href="#body-weight"><b class="n0">169.8</b><span>lb today, 0.4 lower than last week</span></a>
<div class="two"><a href="#body-sleep"><b class="n3" data-calc="y.lastmin / 60" data-dp="1">7.3</b><span>hours slept last night</span></a><a href="#exercise-log"><b class="n3" data-text="y.actmin">165</b><span>active minutes this week</span></a></div>
<a class="more" href="#burn">What you burn in a day${icon("ChevronRight", 20)}</a>
<div class="foot"><a class="btn" href="#weight">Log your weight</a></div>`,
    css: `.w{display:block;margin-top:6px}.w .n0{font-size:54cqw;letter-spacing:0}.w span{display:block;font:600 16px/1.3 var(--text);margin-top:12px}.two{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:28px!important}.two a{background:var(--surface);border-radius:var(--r-lg);padding:16px;display:flex;flex-direction:column;gap:8px;min-height:130px;justify-content:space-between;font:500 14px/1.3 var(--text)}.more{display:flex;align-items:center;justify-content:space-between;min-height:56px;margin-top:8px!important;font:600 16px/1.2 var(--text)}`,
  };

  const weeks = [["Nov 8", 172.0], ["Nov 15", 171.9], ["Nov 22", 171.3], ["Nov 29", 170.8], ["Dec 6", 170.4], ["Dec 13", 170.2], ["Dec 20", 169.8]];
  S["body-weight"] = {
    lead: "Seven weekly averages as a falling row of upright bars",
    html: `<div class="top">${back("body")}<a class="chip" href="#burn">What you burn</a></div><h1 class="t2">Weight trend</h1>
<p class="lab">Weekly averages in lb. The bars start at 168.</p>
<div class="cols" role="img" aria-label="Weekly averages: ${weeks.map(([d, w]) => `${d}, ${w.toFixed(1)}`).join("; ")} pounds">${weeks.map(([d, w], i) => `<p${i === 6 ? ' class="now"' : ""}><b>${w.toFixed(1)}</b><i style="--v:${Math.round((w - 168) * 22)}%"></i><em>${d.replace(" ", "<br>")}</em></p>`).join("")}</div>
<p class="t3">Down 2.2 lb in seven weeks.</p><p class="lab">One day moves a lot with water and salt. The weekly average is steadier.</p>
<div class="foot"><a class="btn" href="#weight">Log your weight</a></div>`,
    css: `.cols{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin:22px 0!important;height:min(300px,40vh)}.cols p{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:6px;min-width:0}.cols b{font:700 16px/1 var(--display);font-stretch:62%}.cols i{display:block;width:100%;height:calc(var(--v) * .7);background:var(--border);border-radius:4px}.cols .now i{background:var(--fg)}.cols em{font:500 12px/1.2 var(--text);font-style:normal;text-align:center;color:var(--soft)}.t3{margin-bottom:8px!important}`,
  };

  const nights = [["Sun", 410], ["Mon", 425], ["Tue", 390], ["Wed", 460], ["Thu", 435], ["Fri", 450]];
  S["body-sleep"] = {
    lead: "Seven nights as sideways bars under the average hours",
    html: `<div class="top">${back("body")}<a class="chip" href="#sources">From Oura</a></div><h1 class="lab">Sleep and recovery</h1>
<p class="avg"><b class="n2" data-calc="y.week / 420 + y.lastmin / 420" data-dp="1">7.2</b><span>hours a night, seven night average</span></p>
<div class="n">${nights.map(([d, m]) => `<p><span>${d}</span><i class="bar"><i style="--v:${Math.round(m / 5.4)}%"></i></i><b>${(m / 60).toFixed(1)}</b></p>`).join("")}<p class="last"><span>Last</span><i class="bar"><i data-bar="y.lastmin / 5.4"></i></i><b data-calc="y.lastmin / 60" data-dp="1">7.3</b></p></div>
<p class="rec">Resting heart rate <b>58</b>. Readiness <b>78</b>. Recovery: <b>Steady</b>. Sample readings from Oura.</p>
<p class="lab" data-if="y.slept">Last night is saved.</p>
<div class="foot"><a class="btn" href="#sleep-log">Log last night</a></div>`,
    css: `.avg{display:flex;align-items:flex-end;gap:14px;margin:8px 0 18px!important}.avg span{font:500 14px/1.35 var(--text);max-width:140px}.n p{display:grid;grid-template-columns:40px 1fr 36px;gap:10px;align-items:center;min-height:30px;font:500 14px/1 var(--text);color:var(--soft)}.n b{color:var(--fg);text-align:right}.n .last{color:var(--fg)}.n .bar{height:12px;border-radius:6px}.rec{margin:16px 0 8px!important;font:500 16px/1.5 var(--text)}`,
  };

  const beds = [["0", "10:00"], ["30", "10:30"], ["60", "11:00"], ["90", "11:30"]], wakes = [["480", "6:00"], ["510", "6:30"], ["540", "7:00"], ["570", "7:30"]];
  S["sleep-log"] = {
    over: "body-sleep", lead: "Bed and wake times as two columns, with the hours they add to",
    html: `<div class="top"><h2 class="t3">Log last night</h2>${ib("", "X", "Close", "data-close")}</div>
<div class="cols"><div role="group" aria-label="Went to bed"><p class="lab">Went to bed</p>${beds.map(([v, t]) => `<button data-set="y.bedm=${v}" data-on="y.bedm=${v}">${t}<small> PM</small></button>`).join("")}</div>
<div role="group" aria-label="Woke up"><p class="lab">Woke up</p>${wakes.map(([v, t]) => `<button data-set="y.wakem=${v}" data-on="y.wakem=${v}">${t}<small> AM</small></button>`).join("")}</div></div>
<p class="sum"><b class="n3" data-calc="y.wakem / 60 - y.bedm / 60" data-dp="1">8.0</b> hours</p>
<button class="btn" data-close data-set="y.lastmin=0;y.lastmin#=y.wakem - y.bedm;y.slept=1">Save</button>`,
    css: `.cols{display:grid;grid-template-columns:1fr 1fr;gap:12px}.cols .lab{margin-bottom:6px!important}.cols button{display:block;width:100%;min-height:48px;border-radius:var(--r-md);font:700 28px/1 var(--display);font-stretch:70%;color:var(--text-muted)}.cols small{font:500 12px/1 var(--text)}.cols button[aria-pressed=true]{background:var(--fg);color:var(--bg)}.sum{margin:12px 0!important;text-align:center;font:600 16px/1 var(--text)}`,
  };

  S["exercise-log"] = {
    lead: "This week's active minutes, then kind and minutes to add more",
    html: `<div class="top">${back("body")}<a class="chip" href="#run-log">Log a run</a></div><h1 class="lab">Activity</h1>
<p class="tot"><b class="n2" data-text="y.actmin">165</b><span>active minutes<br>Sunday to today</span></p>
<div class="kind" role="group" aria-label="Kind">${["Walk", "Strength", "Ride", "Swim", "Yoga"].map((t) => `<button class="chip" data-set="y.type=${t}" data-on="y.type=${t}">${t}</button>`).join("")}</div>
<div class="min"><button class="ib" data-step="y.min" data-by="-5" data-min="5" aria-label="Five minutes less">${icon("Minus", 22)}</button><p><b class="n3" data-text="y.min">30</b> minutes</p><button class="ib" data-step="y.min" data-by="5" data-max="240" aria-label="Five minutes more">${icon("Plus", 22)}</button></div>
<button class="btn" data-set="y.sessions^=Today|$y.type|$y.min|Logged here;y.actmin#=y.min;y.added=1;y.min=30">Add <span data-text="y.type">Walk</span></button>
<p class="lab" data-if="y.added">Added to this week.</p>
<ul class="log" data-each="y.sessions" data-new><template><li><b>{1}</b><span>{0}, {3}</span><em>{2} min</em></li></template></ul>`,
    css: `.tot{display:flex;gap:14px;align-items:flex-end;margin:6px 0 16px!important;font:500 14px/1.35 var(--text)}.kind{display:flex;flex-wrap:wrap;gap:8px}.min{display:flex;align-items:center;justify-content:space-between;margin:14px 0!important}.min p{font:500 14px/1 var(--text)}.log{margin:14px 0 20px!important}.log li{display:grid;grid-template-columns:1fr auto;padding:10px 14px;border-radius:var(--r-md);background:var(--surface);margin-bottom:6px}.log b{font:600 16px/1.3 var(--text)}.log span{font:400 14px/1.3 var(--text);color:var(--soft)}.log em{grid-area:1/2/3/3;align-self:center;font:700 28px/1 var(--display);font-stretch:70%;font-style:normal}`,
  };

  S.burn = {
    lead: "A sum written down the screen: food eaten plus weight change",
    html: `<div class="top">${back("body")}<a class="chip" href="#body-weight">Weight trend</a></div><h1 class="t2">What you burn</h1>
<div class="sum"><p><b class="n3">2,240</b><span>kcal you eat on an average day</span></p><p><b class="n3">+150</b><span>from your weight trend going down 0.6 lb in two weeks</span></p>
<p class="res"><b class="n1">2,390</b><span>kcal a day, our estimate</span></p></div>
<p class="t3">Likely between 2,250 and 2,530.</p><p class="lab">Your watch shows about 420 active kcal a day. We don't add that on top.</p>
<div class="foot"><a class="btn alt" href="#targets">See your targets</a></div>`,
    css: `.sum{margin:20px 0 14px!important}.sum p{display:flex;align-items:center;gap:16px;font:500 14px/1.4 var(--text)}.sum p+p{margin-top:14px!important}.sum p b{min-width:130px}.sum .res{display:block;border-top:3px solid var(--fg);padding-top:14px}.res .n1{display:block;margin-bottom:8px}.t3{margin-bottom:8px!important}`,
  };

  S.sources = {
    lead: "Each connected app as a tall block with its own last result",
    html: `<div class="top">${back("account")}</div><h1 class="t2">Connected apps</h1>
<section><h2>Apple Health</h2><p data-if="!y.syncA">Last sync today at 6:10 AM.</p><p data-if="y.syncA" role="status">Synced just now: 34 active minutes and weight 169.8 lb.</p>
<div><button class="chip" data-set="y.syncA=1">${icon("RefreshCw", 18)}Sync Apple Health</button><a class="link" href="#shortcut">Set up</a></div></section>
<section><h2>Oura</h2><div data-if="y.oura"><p data-if="!y.syncO">Last sync today at 6:45 AM.</p><p data-if="y.syncO" role="status">Synced just now: 7.3 hours of sleep and readiness 78.</p>
<div data-if="!y.ask_oura"><button class="chip" data-set="y.syncO=1">${icon("RefreshCw", 18)}Sync Oura</button><button class="link" data-set="y.ask_oura=1">Disconnect</button></div>
<div data-if="y.ask_oura"><p>Stop reading sleep from Oura?</p><button class="chip" data-set="y.oura=;y.ask_oura=">Yes, disconnect</button><button class="link" data-set="y.ask_oura=">Keep it</button></div></div>
<div data-if="!y.oura"><p>Not connected.</p><button class="chip" data-set="y.oura=1;y.syncO=">Connect Oura</button></div></section>
<section><h2>Health Auto Export</h2><p>Not set up. It is a paid iPhone app.</p><button class="link" data-toggle="y.hae">How to set it up</button>
<ol data-if="y.hae"><li>1. Buy and open Health Auto Export.</li><li>2. Add a new automation that sends to a web address.</li><li>3. Paste your address and key from AI apps.</li></ol><a class="link" data-if="y.hae" href="#connections">Get a key</a></section>`,
    css: `section{background:var(--surface);border-radius:var(--r-lg);padding:16px;margin-top:10px!important}section h2{font:800 40px/1 var(--display);font-stretch:58%;text-transform:uppercase;margin-bottom:8px!important}section p,section li{font:400 14px/1.45 var(--text);margin-bottom:8px!important}section div>div{display:flex;flex-wrap:wrap;gap:12px;align-items:center}section>div:not([data-if]){display:flex;gap:16px;align-items:center}section:last-of-type{margin-bottom:20px!important}`,
  };

  const steps = [["Get your code", "Copy this one-time code: SAMPLE-4F8K-29QD. It works once."], ["Make the Shortcut", "In the Shortcuts app, add one called Send Health to JADOS and paste the code."], ["Allow Health", "Let it read steps, active energy, weight and sleep."], ["Run it daily", "Run it once to test, then set it to repeat every morning."]];
  S.shortcut = {
    lead: "One giant step number at a time, four in all",
    html: `<div class="top">${back("sources", "X", "Close")}<span class="lab">About 5 minutes</span></div><h1 class="lab">Connect Apple Health</h1>
${steps.map(([t, d], i) => `<div data-if="y.step=${i + 1}"><p class="num"><b class="n0">${i + 1}</b><span>of 4</span></p><h2 class="t1">${t}</h2><p class="d">${d}</p></div>`).join("")}
<div class="foot"><button class="btn" data-if="y.step lt 4" data-step="y.step" data-max="4" data-min="1" data-from="1">Next step</button><a class="btn" data-if="y.step=4" href="#sources" data-set="y.syncA=1;y.step=1">I ran it</a><button class="btn quiet" data-if="y.step gt 1" data-step="y.step" data-by="-1" data-min="1">Step back</button></div>`,
    css: `.num{display:flex;align-items:flex-end;gap:12px;margin:18px 0!important;font:600 20px/1 var(--text);color:var(--soft)}.num .n0{font-size:70cqw;color:var(--fg)}h2{margin-bottom:12px!important}.d{font:500 16px/1.55 var(--text);overflow-wrap:anywhere}`,
  };

  // Targets. A macro turns by 5 g and the calories follow it; calories turn by 100 by moving carbs. Floors: fat 50 g, carbs 100 g.
  const dial = (key, name, per, floor, cls) => `<div class="d ${cls}"><button class="ib" data-if="${key} gt ${floor + 4}" data-set="${key}#=-5;goal.kcal#=-${per * 5}" aria-label="${name} 5 grams less">${icon("Minus", 22)}</button><button class="ib" disabled data-if="!${key} gt ${floor + 4}" aria-label="${name} is at its floor">${icon("Lock", 18)}</button><p><b class="n2" data-calc="${key}">0</b><span>g ${name.toLowerCase()}</span></p><button class="ib" data-set="${key}#=5;goal.kcal#=${per * 5}" aria-label="${name} 5 grams more">${icon("Plus", 22)}</button></div>`;
  S.targets = {
    lead: "Calories, protein, carbs and fat as huge figures you turn up and down",
    html: `<div class="top">${back("account")}<a class="chip" href="#target-mode">Grams or percent</a></div><h1 class="lab">Daily targets</h1>
<div class="d k"><button class="ib" data-if="goal.c gt 124" data-set="goal.c#=-25;goal.kcal#=-100" aria-label="100 calories less">${icon("Minus", 22)}</button><button class="ib" disabled data-if="!goal.c gt 124" aria-label="Carbs are at their floor">${icon("Lock", 18)}</button><p><b class="n2" data-calc="goal.kcal">0</b><span>kcal a day</span></p><button class="ib" data-set="goal.c#=25;goal.kcal#=100" aria-label="100 calories more">${icon("Plus", 22)}</button></div>
${dial("goal.p", "Protein", 4, 50, "p")}${dial("goal.c", "Carbs", 4, 100, "c")}${dial("goal.f", "Fat", 9, 50, "f")}
<p class="lab">Calories move your carbs, never protein. Fat stays at 50 g or more, carbs at 100 g or more.</p>
<p class="lab">First set on December 8.</p>
<div class="more"><a class="link" href="#target-proposal">A new target offer</a><a class="link" href="#auto-targets">Targets that adjust</a></div>`,
    css: `.d{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--border)}.d p{text-align:center;display:flex;flex-direction:column;align-items:center;gap:4px}.d span{font:600 14px/1 var(--text)}.d .n2{font-size:64px}.k .n2{font-size:112px}.p span{color:var(--protein)}.c span{color:var(--carbs)}.f span{color:var(--fat)}.d button[disabled]{color:var(--text-muted)!important}.lab{margin-top:10px!important}.more{display:flex;flex-wrap:wrap;gap:0 20px;margin-bottom:20px!important}`,
  };

  // Percent view reads goal.* and adds the draft moves y.ap, y.ac, y.af. The real shares total 100, so the draft total is 100 + y.off.
  const pct = [["p", "Protein", "goal.p * 400 / goal.kcal + y.ap", "y.ap"], ["c", "Carbs", "goal.c * 400 / goal.kcal + y.ac", "y.ac"], ["f", "Fat", "goal.f * 900 / goal.kcal + y.af", "y.af"]];
  const reset = "y.ap=0;y.ac=0;y.af=0;y.off=0";
  S["target-mode"] = {
    over: "targets", lead: "Grams and percent as two tabs over one split, with its total",
    html: `<div class="top"><h2 class="t3">Grams or percent</h2>${ib("", "X", "Close", "data-close")}</div>
<div class="tabs"><button class="chip" data-set="y.mode=g;${reset}" data-on="y.mode=g">Grams</button><button class="chip" data-set="y.mode=pct" data-on="y.mode=pct">Percent</button></div>
<div data-if="y.mode=g">${[["p", "Protein"], ["c", "Carbs"], ["f", "Fat"]].map(([k, l]) => `<p class="r"><span>${l}</span><b data-calc="goal.${k}">0</b> g</p>`).join("")}<p class="r t"><span>Total</span><b data-calc="goal.kcal">0</b> kcal</p><button class="btn" data-close>Done</button></div>
<div data-if="y.mode=pct">${pct.map(([k, l, calc, key]) => `<p class="r"><span>${l}</span><button class="ib" data-set="${key}#=-1;y.off#=-1" aria-label="${l} 1 percent less">${icon("Minus", 20)}</button><b data-calc="${calc}">0</b> %<button class="ib" data-set="${key}#=1;y.off#=1" aria-label="${l} 1 percent more">${icon("Plus", 20)}</button></p>`).join("")}
<p class="r t"><span>Total</span><b data-calc="100 + y.off">100</b> %</p>
<p class="err" role="alert" data-if="!y.off=0">The total must be 100%. Change another number.</p>
<p class="err" role="alert" data-if="goal.f + goal.kcal * y.af / 900 lt 50">Fat can't go under 50 g.</p>
<p class="err" role="alert" data-if="goal.c + goal.kcal * y.ac / 400 lt 100">Carbs can't go under 100 g.</p>
<button class="btn" data-close data-if="y.off=0 & goal.f + goal.kcal * y.af / 900 gt 49.99 & goal.c + goal.kcal * y.ac / 400 gt 99.99" data-set="goal.p#=goal.kcal * y.ap / 400;goal.c#=goal.kcal * y.ac / 400;goal.f#=goal.kcal * y.af / 900;${reset}">Save split</button></div>`,
    css: `.tabs{display:flex;gap:8px;margin-bottom:10px!important}.r{display:flex;align-items:center;gap:8px;min-height:52px;border-top:1px solid var(--border);font:500 16px/1 var(--text)}.r span{margin-right:auto}.r b{font:800 40px/1 var(--display);font-stretch:62%;min-width:56px;text-align:right}.t{border-top:3px solid var(--fg);margin-bottom:12px!important}.err{color:var(--danger);margin-bottom:8px!important;font:600 14px/1.4 var(--text)}`,
  };

  S["auto-targets"] = {
    lead: "One large on or off switch, then today's activity beside the usual",
    html: `<div class="top">${back("targets")}<a class="chip" href="#sources">Connected apps</a></div><h1 class="t1">Targets that adjust</h1>
<div class="sw1"><p data-if="y.auto">On. Active days can raise today's calories.</p><p data-if="!y.auto">Off. Your target stays the same every day.</p><button class="sw" role="switch" data-toggle="y.auto" data-on="y.auto" aria-label="Adjust targets"></button></div>
<div class="vs"><p><b class="n2">34</b><span>active minutes so far today</span></p><p><b class="n2">30</b><span>usual for a Saturday by now</span></p></div>
<p class="t3" data-if="y.auto">No change today. You're close to a usual Saturday.</p>
<p class="lab">Today's calories: <span data-text="kcalTarget"></span>. Protein does not change.</p>
<p class="lab">We look at your activity today and your weight trend. Sleep does not change targets.</p>
<div class="foot"><a class="btn alt" href="#targets">Set them yourself</a></div>`,
    css: `.sw1{display:flex;align-items:center;gap:16px;margin:16px 0!important;font:600 16px/1.4 var(--text)}.sw1 p{flex:1}.vs{display:grid;grid-template-columns:1fr 1fr;margin:8px 0 20px!important}.vs p{display:flex;flex-direction:column;gap:8px;font:500 14px/1.35 var(--text)}.vs p+p{border-left:1px solid var(--border);padding-left:16px}.vs p+p b{color:var(--soft)}.lab{margin-top:10px!important}`,
  };
  return S;
};
