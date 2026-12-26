// Train: lifting, runs, programs, routes, coach, gear and music. Every screen is drawn for its own job.
// All sample numbers are invented. State keys start with "t.".
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const KINDS = ["lift", "run", "rest"];
const KIND = { lift: "Lift", run: "Run", rest: "Rest" };

export const state = {
  "t.lift.set": "3", "t.lift.w3": "50", "t.lift.r3": "10", "t.lift.w4": "50", "t.lift.r4": "10", "t.lift.effort": "", "t.lift.done": "",
  "t.ex.swap": "", "t.ex.page": "exercise", "t.iv.paused": "", "t.sr.fix": "", "t.pg.week": "3",
  "t.pb.goal": "stronger", "t.pb.Mon": "lift", "t.pb.Tue": "rest", "t.pb.Wed": "run", "t.pb.Thu": "rest", "t.pb.Fri": "lift", "t.pb.Sat": "rest", "t.pb.Sun": "rest", "t.pb.added": "",
  "t.re.n1": "3", "t.re.r1": "10", "t.re.n2": "3", "t.re.r2": "8", "t.re.n3": "3", "t.re.r3": "10", "t.re.n4": "3", "t.re.r4": "12", "t.re.n5": "4", "t.re.r5": "10", "t.re.gone4": "",
  "t.rl.kind": "run", "t.rl.miles": "3", "t.rl.min": "28", "t.rl.day": "today", "t.rl.felt": "steady", "t.rl.saved": "",
  "t.en.week": "3", "t.rt.sort": "distance", "t.rt.pick": "", "t.ri.saved": "",
  "t.as.distance": "1", "t.as.time": "1", "t.as.pace": "1", "t.as.date": "1", "t.as.effort": "", "t.as.route": "", "t.as.shared": "",
  "t.cc.playing": "", "t.cn.rec": "", "t.cn.sent": "", "t.cn.play": "", "t.ci.joined": "",
  "t.gr.db": "", "t.gr.mat": "", "t.gr.water": "", "t.gr.towel": "", "t.gr.shoes": "",
  "t.mu.mix": "drive", "t.mu.on": "1",
};

export default ({ icon, clip, thumb, ib, nav, cap }) => {
  const db = (n, alt) => clip(`dumbbell-${n}`, alt);
  const bleed = "margin:calc(var(--top)*-1) -16px 0";
  const back = (to, label = "Back") => ib(to, "ArrowLeft", label, "data-back");
  const close = `<button class="ib" aria-label="Close" data-close>${icon("X", 22)}</button>`;
  const S = {};

  // ---------- Hub ----------
  S.train = {
    html: `<div class="hero">${clip("goblet-squat", "A lifter holding one dumbbell at the chest, ready to squat")}
<div class="over"><span class="pill">Saturday</span><span class="two">${ib("body", "HeartPulse", "Body")}${ib("dash", "Sparkles", "Ask Dash")}</span></div></div>
<div class="today"><h1 class="t1">Lower body</h1><p><span data-if="!t.lift.done">5 moves, about 40 minutes</span><span data-if="t.lift.done">Done today. 7,460 lb lifted.</span></p>
<a class="seeall" href="#routine">See the moves${icon("ArrowRight", 20)}</a></div>
<ul class="idx">
<li><a href="#train-routines"><b>Routines</b><small>3 saved</small></a></li>
<li><a href="#programs"><b>Programs</b><small>Week 3 of 4</small></a></li>
<li><a href="#train-runs"><b>Runs and rides</b><small>12.6 miles this week</small></a></li>
<li><a href="#train-history"><b>History</b><small>Last lift Tuesday</small></a></li>
<li><a href="#coach-corner"><b>Your coach</b><small>New note from Nora</small></a></li>
<li><a href="#nutrition-review"><b>Food and training</b><small>Burned and eaten</small></a></li>
</ul>
<div class="foot"><div data-if="!t.lift.done & t.lift.set=3">${cap("Goblet squat, set 3", "4 moves done", "lift", "Resume")}</div>
<div data-if="!t.lift.done & t.lift.set=4">${cap("Goblet squat, set 4", "4 moves done", "lift", "Resume")}</div>
<div data-if="t.lift.done">${cap("Nice work", "Saved to History", "lift-finish", "See totals")}</div>${nav("train")}</div>`,
    css: `.hero{position:relative;${bleed};background:var(--capsule)}.hero>img{width:100%;aspect-ratio:4/5;object-fit:cover;object-position:50% 30%}
.over{position:absolute;left:16px;right:16px;top:max(16px,calc(var(--top) - 8px));display:flex;justify-content:space-between;align-items:center}.pill{padding:0 18px;height:44px;border-radius:99px;background:var(--background);display:grid;place-items:center;font:600 14px/1 var(--text)}.two{display:flex;gap:8px}.over .ib{background:var(--background)}
.today{margin:0 -16px;padding:20px 16px 20px;background:var(--capsule);color:var(--on-primary);border-radius:0 0 32px 32px;display:grid;grid-template-columns:1fr auto;align-items:end;gap:4px 12px}.today h1{grid-column:1/-1;font-size:52px}.today p{color:var(--on-primary-muted);font:500 16px/1.3 var(--text)}.today .seeall{display:flex;align-items:center;gap:6px;min-height:44px;font:600 14px/1 var(--text)}
.idx{display:grid;grid-template-columns:1fr 1fr;margin-top:12px!important;padding-bottom:8px!important}.idx li{border-bottom:1px solid var(--border);min-width:0}.idx li:nth-child(odd){border-right:1px solid var(--border)}.idx a{display:block;min-height:96px;padding:18px 8px 14px}.idx li:nth-child(even) a{padding-left:16px}.idx b{display:block;font:600 20px/1.15 var(--text);letter-spacing:-.02em}.idx small{display:block;margin-top:8px;font:500 14px/1.25 var(--text);color:var(--soft)}`,
  };

  // ---------- Routines and history ----------
  const routines = [["01", "Lower body", "5 moves, 40 min", "Last done Tuesday", ["romanian-deadlift", "split-squat", "sumo-deadlift"]], ["02", "Push day", "4 moves, 35 min", "Last done Monday", ["floor-press", "overhead-press", "arnold-press"]], ["03", "Back and pull", "4 moves, 30 min", "Not done yet", ["bent-over-row", "gorilla-row", "reverse-fly"]]];
  S["train-routines"] = {
    html: `<div class="top">${back("train")}<a class="chip" href="#routine-edit">${icon("Plus", 18)}Add a routine</a></div>
<h1 class="t1">Your routines</h1>
<ol class="cards">${routines.map(([n, name, meta, last, moves], i) => `<li class="c${i}"><a class="open" href="#routine"><b class="no">${n}</b><span><h2>${name}</h2><small>${meta}<br>${last}</small></span></a>
<div class="pics">${moves.map((m) => db(m, "")).join("")}</div>
<a class="start" href="#lift" data-set="t.lift.set=3;t.lift.done=">Start ${name.toLowerCase()}</a></li>`).join("")}</ol><div class="foot"></div>`,
    css: `h1{margin-bottom:20px!important}.cards{display:grid;gap:16px}.cards li{border-radius:32px;background:var(--surface);padding:20px 16px 16px}
.open{display:flex;gap:14px;align-items:flex-start;min-height:72px}.no{font:300 72px/.8 var(--text);letter-spacing:-.06em}.open h2{font:600 24px/1.1 var(--text);letter-spacing:-.03em}.open small{display:block;margin-top:6px;font:500 14px/1.4 var(--text);color:var(--soft)}
.pics{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:16px 0 12px}.pics img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:12px}
.start{display:grid;place-items:center;min-height:52px;border-radius:99px;background:var(--background);font:600 16px/1 var(--text)}.c0 .start{background:var(--primary);color:var(--on-primary)}`,
  };

  const hist = [["26", "Sat", "train-runs", "Saturday plan", "Easy run, 4 miles", "Not done yet", "next"], ["25", "Fri", "routes", "Long run", "5.6 miles, 50:05", "Run", ""], ["24", "Thu", "train-runs", "Easy run", "2.40 miles, 21:05", "Run", ""], ["23", "Wed", "routes", "Steady run", "4.6 miles, 40:10", "Run", ""], ["22", "Tue", "session-review", "Lower body", "10 sets, 38 min", "Check 1 number", "flag"], ["21", "Mon", "routine", "Push day", "12 sets, 34 min", "Lift", ""], ["19", "Sat", "routes", "Easy run", "3.0 miles, 27:12", "Run", ""], ["17", "Thu", "routine", "Lower body", "15 sets, 41 min", "Lift", ""]];
  S["train-history"] = {
    html: `<div class="top">${back("train")}<a class="chip" href="#run-log">${icon("Plus", 18)}Log one</a></div>
<h1 class="t1">History</h1><p class="lab">December</p>
<ol class="line">${hist.map(([d, w, to, name, meta, tag, cls]) => `<li class="${cls}"><a href="#${to}"><span class="d"><b>${d}</b><small>${w}</small></span><span class="what"><b>${name}</b><small>${meta}</small><em>${tag}</em></span></a></li>`).join("")}</ol><div class="foot"></div>`,
    css: `h1+p{margin-top:6px!important}.line{margin-top:20px!important}.line a{display:grid;grid-template-columns:56px 1fr;column-gap:20px}
.d{display:grid;justify-items:center;align-content:start;position:relative;padding-top:4px}.d b{width:52px;height:52px;border-radius:99px;background:var(--surface);display:grid;place-items:center;font:600 20px/1 var(--text)}.d small{font:500 12px/1 var(--text);color:var(--soft);margin-top:6px}
.d:after{content:"";position:absolute;right:-12px;top:0;bottom:0;width:2px;background:var(--border)}
.what{padding:6px 0 28px;min-width:0}.what b{display:block;font:600 20px/1.2 var(--text);letter-spacing:-.02em}.what small{display:block;font:500 16px/1.4 var(--text);color:var(--soft)}em{display:inline-block;margin-top:8px;font:600 12px/1 var(--text);padding:7px 10px;border-radius:99px;background:var(--surface)}
.next .d b{background:var(--background);border:2px dashed var(--text-muted)}.flag .d b{background:var(--primary);color:var(--on-primary)}.flag em{background:var(--primary);color:var(--on-primary)}`,
  };

  const lifts = [["Romanian deadlift", [["30 × 10"], ["SUSPECT"], ["30 × 10"]]], ["Split squat", [["15 × 8"], ["15 × 8"], ["15 × 8"]]], ["Goblet squat", [["45 × 10"], ["45 × 10"], ["45 × 9"], ["45 × 8"]]]];
  S["session-review"] = {
    html: `<div class="top">${back("train-history")}<span class="lab">Tue, December 22</span></div>
<h1 class="t2">Lower body, Tuesday</h1>
<p class="sum"><span><b>38</b>minutes</span><span><b>10</b>sets</span><span><b>7</b>effort</span></p>
<div class="doubt" data-if="!t.sr.fix"><p class="t3">Was that 300 lb?</p><p>Romanian deadlift, set 2. Your other sets were 30 lb.</p><div><button class="btn" data-set="t.sr.fix=30" data-toast="Fixed to 30 lb">Change to 30 lb</button><button class="btn white" data-set="t.sr.fix=300" data-toast="Kept at 300 lb">Keep 300 lb</button></div></div>
<p class="ok" data-if="t.sr.fix">${icon("Check", 20)}<span>Set 2 saved at <span data-text="t.sr.fix"></span> lb</span></p>
<div class="led">${lifts.map(([n, sets]) => `<section><h2>${n}</h2><ol>${sets.map(([s], i) => `<li${s === "SUSPECT" ? ' class="q"' : ""}><small>${i + 1}</small>${s === "SUSPECT" ? `<b data-if="!t.sr.fix">300 × 10</b><b data-if="t.sr.fix"><span data-text="t.sr.fix"></span> × 10</b>` : `<b>${s}</b>`}</li>`).join("")}</ol></section>`).join("")}</div>
<div class="foot"><a class="btn soft" href="#routine">Open the routine</a></div>`,
    css: `.sum{display:grid;grid-template-columns:repeat(3,1fr);margin:18px 0!important}.sum span{font:500 14px/1.2 var(--text);color:var(--soft)}.sum b{display:block;font:300 48px/1 var(--text);letter-spacing:-.05em;color:var(--text-primary)}
.doubt{border:2px solid var(--primary);border-radius:20px;padding:16px}.doubt p{font:500 14px/1.4 var(--text)}.doubt .t3{font:600 20px/1.2 var(--text);margin-bottom:4px}.doubt div{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px}.doubt .btn{min-height:48px;padding:0 10px;font-size:14px}.doubt .white{background:var(--surface)}
.ok{display:flex;gap:10px;align-items:center;min-height:48px;border-radius:99px;background:var(--surface);padding:0 18px!important;font:600 14px/1.3 var(--text)}
.led section{margin-top:22px}.led h2{font:600 16px/1.3 var(--text);padding-bottom:8px;border-bottom:2px solid var(--primary)}.led li{display:flex;gap:16px;align-items:baseline;min-height:36px;padding-top:8px}.led small{width:16px;font:500 14px/1 var(--text);color:var(--soft)}.led b{font:500 20px/1 var(--text);font-variant-numeric:tabular-nums;margin-left:auto}.led .q b{background:var(--primary);color:var(--on-primary);border-radius:12px;padding:4px 8px;margin-right:-8px}`,
  };

  // ---------- Programs ----------
  const covers = [["strength", "Get stronger", "Dumbbell strength", "3 days a week", "sumo-deadlift", "program", ""], ["muscle", "Build muscle", "Hypertrophy split", "4 days a week", "overhead-press", "program-build", "muscle"], ["hybrid", "Run + lift", "Two lifts, two runs", "4 days a week", "reverse-lunge", "program-build", "hybrid"], ["move", "Move better", "Mobility and recovery", "3 days a week", "split-squat", "program-build", "move"], ["short", "Short on time", "Express 25", "25 minutes a session", "arnold-press", "program-build", "short"]];
  S.programs = {
    html: `<div class="top">${back("train")}<a class="chip" href="#program-build">${icon("Plus", 18)}Build your own</a></div>
<h1 class="t1">Programs</h1>
<ul class="cov">${covers.map(([k, goal, name, meta, ph, to, set]) => `<li class="${k}"><a href="#${to}"${set ? ` data-set="t.pb.goal=${set}"` : ""}><span><em>${goal}</em><b>${name}</b><small>${meta}</small><i>${to === "program" ? "Week 3 of 4" : "Set up"}</i></span>${db(ph, "")}</a></li>`).join("")}</ul><div class="foot"></div>`,
    css: `h1{margin-bottom:18px!important}.cov{display:grid;gap:12px}.cov a{display:grid;grid-template-columns:minmax(0,1fr) 40%;border-radius:32px;overflow:hidden;background:var(--capsule);color:var(--on-primary)}.cov img{width:100%;height:208px;object-fit:cover}
.cov span{display:flex;flex-direction:column;align-items:flex-start;padding:20px 8px 18px 20px}.cov em{font:600 14px/1.2 var(--text);color:var(--on-primary-muted)}.cov b{margin-top:8px;font:600 24px/1.1 var(--text);letter-spacing:-.03em}.cov small{margin-top:8px;font:500 14px/1.3 var(--text);color:var(--on-primary-muted)}.cov i{margin-top:auto;display:inline-flex;align-items:center;height:36px;padding:0 14px;border-radius:99px;background:var(--track);font:600 14px/1 var(--text)}.strength i{background:var(--yellow);color:var(--text-primary)}`,
  };

  const weeks = [["Learn the moves", "Light weights, clean reps"], ["Same moves, one more rep", "Stop with three reps left"], ["Add a little weight", "5 lb more on the big lifts"], ["Heaviest week", "Match last week, then add one set"]];
  S.program = {
    html: `<div class="top">${back("programs")}<span class="lab">4 weeks, 3 days each</span></div>
<h1 class="t1">Dumbbell strength</h1>
<div class="grid"><div class="h"><span>Week</span><span>Upper</span><span>Lower</span><span>Full</span></div>
${weeks.map((w, i) => { const n = i + 1; return `<button class="${n < 3 ? "done" : n === 3 ? "now" : ""}" data-set="t.pg.week=${n}" data-on="t.pg.week=${n}" aria-label="Week ${n}"><b>${n}</b>${[0, 1, 2].map((d) => `<span>${n < 3 || (n === 3 && d === 0) ? icon("Check", 18) : ""}</span>`).join("")}</button>`; }).join("")}</div>
${weeks.map(([t, s], i) => `<div class="wk" data-if="t.pg.week=${i + 1}"><h2 class="t3">Week ${i + 1}: ${t.toLowerCase()}</h2><p>${s}.</p></div>`).join("")}
<div class="foot">${cap("Next up", "Lower body, 40 min", "routine", "Open")}</div>`,
    css: `h1{margin-bottom:18px!important}.grid .h,.grid button{display:grid;grid-template-columns:40px repeat(3,1fr);gap:6px;width:100%;align-items:center}.h{font:500 14px/1 var(--text);color:var(--soft);text-align:center;padding-bottom:8px}.h span:first-child{font-size:12px;text-align:left}
.grid button{min-height:76px;border-radius:12px}.grid button+button{margin-top:6px}.grid b{font:600 20px/1 var(--text)}.grid button span{height:70px;border-radius:12px;background:var(--surface);display:grid;place-items:center}.grid .done span{background:var(--primary);color:var(--on-primary)}.grid .now span:first-of-type{background:var(--primary);color:var(--on-primary)}.grid .now span+span{background:var(--background);border:2px solid var(--primary)}
.grid button[aria-pressed=true] b{width:36px;height:36px;border-radius:99px;background:var(--primary);color:var(--on-primary);display:grid;place-items:center}
.wk{margin-top:20px}.wk p{margin-top:6px!important;color:var(--soft)}`,
  };

  const goals = [["stronger", "Get stronger"], ["muscle", "Build muscle"], ["hybrid", "Run + lift"], ["move", "Move better"], ["short", "Short on time"]];
  S["program-build"] = {
    html: `<div class="top">${back("programs")}<span class="lab">Step 1 of 2</span></div>
<h1 class="t2">Build a program</h1>
<div class="strip goals">${goals.map(([k, l]) => `<button class="chip" data-set="t.pb.goal=${k}" data-on="t.pb.goal=${k}">${l}</button>`).join("")}</div>
<ul class="week">${DAYS.map((d) => `<li><b>${d}</b><div role="group" aria-label="${d}">${KINDS.map((k) => `<button data-set="t.pb.${d}=${k};t.pb.added=" data-on="t.pb.${d}=${k}" class="${k}">${KIND[k]}</button>`).join("")}</div></li>`).join("")}</ul>
<div class="foot"><a class="btn" href="#program-review">Review your week</a></div>`,
    css: `.goals{margin-top:16px!important}.week{margin-top:12px!important}.week li{display:grid;grid-template-columns:52px 1fr;align-items:center;min-height:62px;border-bottom:1px solid var(--border)}.week b{font:600 20px/1 var(--text);letter-spacing:-.02em}
.week div{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.week button{min-height:46px;border-radius:12px;text-align:center;font:600 14px/1 var(--text);color:var(--text-muted)}.week [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.week .rest[aria-pressed=true]{background:var(--surface);color:var(--text-primary)}`,
  };

  // Moving a day swaps it with the day beside it. One hidden button per pair of kinds keeps it to plain state writes.
  const swaps = (d, e, label, name) => KINDS.flatMap((a) => KINDS.map((b) => `<button aria-label="${label}" data-if="t.pb.${d}=${a} & t.pb.${e}=${b}" data-set="t.pb.${d}=${b};t.pb.${e}=${a};t.pb.added=">${icon(name, 20)}</button>`)).join("");
  S["program-review"] = {
    html: `<div class="top">${back("program-build")}<span class="lab">Step 2 of 2</span></div>
<h1 class="t2">Review your program</h1>
<p class="goal">${goals.map(([k, l]) => `<span data-if="t.pb.goal=${k}">${l}</span>`).join("")}</p>
<ol class="days">${DAYS.map((d, i) => `<li><b class="d">${d}</b><span class="k">${KINDS.map((k) => `<span class="${k}" data-if="t.pb.${d}=${k}">${{ lift: "Full body lift", run: "Easy run", rest: "Rest" }[k]}</span>`).join("")}</span>
<span class="mv"><span>${i ? swaps(d, DAYS[i - 1], `Move ${d} earlier`, "ChevronUp") : ""}</span><span>${i < 6 ? swaps(d, DAYS[i + 1], `Move ${d} later`, "ChevronDown") : ""}</span></span></li>`).join("")}</ol>
<div class="foot"><a class="btn" data-if="!t.pb.added" href="#train" data-set="t.pb.added=1" data-toast="Added to your week">Add to my week</a><a class="btn soft" data-if="t.pb.added" href="#train">See it on Train</a></div>`,
    css: `.goal{margin-top:8px!important;font:500 16px/1.3 var(--text);color:var(--soft)}.days{margin-top:14px!important;display:grid;gap:6px}.days li{display:grid;grid-template-columns:48px minmax(0,1fr) 92px;align-items:center;min-height:56px;gap:6px}.d{font:600 16px/1 var(--text)}
.k>span{display:flex;align-items:center;min-height:52px;border-radius:12px;padding:0 14px;font:600 16px/1.2 var(--text)}.k .lift{background:var(--primary);color:var(--on-primary)}.k .run{background:var(--ice)}.k .rest{color:var(--soft);background:var(--surface)}
.mv{display:grid;grid-template-columns:44px 44px;gap:4px}.mv button{width:44px;height:44px;border-radius:99px;display:grid;place-items:center;text-align:center;background:var(--surface)}`,
  };

  // ---------- Routine ----------
  const order = [["romanian-deadlift", "Romanian deadlift", "3 × 10, 30 lb"], ["split-squat", "Split squat", "3 × 8 each side, 15 lb"], ["sumo-deadlift", "Sumo deadlift", "3 × 10, 50 lb"], ["glute-bridge", "Glute bridge", "3 × 12, 40 lb"]];
  S.routine = {
    html: `<div class="top">${back("train")}<span class="two">${ib("music", "Music", "Workout music")}${ib("routine-edit", "Pencil", "Edit routine")}</span></div>
<h1 class="t1">Lower body</h1><p class="lab">5 moves in this order, about 40 minutes</p>
<ol class="run">${order.map(([p, n, s], i) => `<li><div class="m">${db(p, n)}<span><i>${i + 1}</i><b>${n}</b><small>${s}</small></span></div></li>`).join("")}
<li><a class="m" href="#exercise" data-href="t.ex.page"><span class="ph"><span data-if="!t.ex.swap">${clip("goblet-squat", "Goblet squat")}</span><span data-if="t.ex.swap">${db("front-squat", "Front squat")}</span></span><span><i>5</i><b data-if="!t.ex.swap">Goblet squat</b><b data-if="t.ex.swap">Front squat</b><small>4 × 10, 50 lb</small></span></a></li></ol>
<a class="need" href="#gear">${icon("Backpack", 22)}<span><b>What you need</b><small>Two dumbbells and a mat</small></span>${icon("ChevronRight", 20)}</a>
<div class="foot">${cap("Ready when you are", "Starts your timer", "lift", "Start", 'data-set="t.lift.set=3;t.lift.done="')}</div>`,
    css: `.two{display:flex;gap:8px}h1+p{margin-top:6px!important}.run{display:grid;grid-template-columns:1fr 1fr;gap:20px 10px;margin-top:20px!important}.run .m{display:block}.run img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:20px}.run li:first-child{grid-column:1/-1}.run li:first-child img{aspect-ratio:4/5;object-position:50% 45%}.ph{display:block}
.run .m>span:last-child{display:grid;grid-template-columns:36px minmax(0,1fr);column-gap:8px;margin-top:10px}.run i{grid-row:1/3;width:36px;height:36px;border-radius:99px;background:var(--primary);color:var(--on-primary);display:grid;place-items:center;font:600 16px/1 var(--text)}.run b{font:600 16px/1.2 var(--text)}.run small{font:500 14px/1.3 var(--text);color:var(--soft)}
.need{display:flex;align-items:center;gap:14px;margin-top:24px;min-height:72px;border-radius:20px;background:var(--surface);padding:0 18px}.need span{flex:1}.need b{display:block;font:600 16px/1.2 var(--text)}.need small{font:500 14px/1.3 var(--text);color:var(--soft)}`,
  };

  const rows = [[1, "Romanian deadlift"], [2, "Split squat"], [3, "Sumo deadlift"], [4, "Glute bridge"], [5, "Goblet squat"]];
  const stp = (key, name, what, max) => `<span class="st"><button aria-label="Fewer ${what} for ${name}" data-step="${key}" data-by="-1" data-min="1">${icon("Minus", 18)}</button><b data-text="${key}"></b><button aria-label="More ${what} for ${name}" data-step="${key}" data-by="1" data-max="${max}">${icon("Plus", 18)}</button></span>`;
  S["routine-edit"] = {
    html: `<div class="top">${back("routine")}<a class="chip" href="#exercise-switch">${icon("Repeat", 18)}Swap a move</a></div>
<h1 class="t2">Edit routine</h1>
<input class="in" aria-label="Routine name" data-key="t.re.name" placeholder="Lower body">
<div class="tab"><div class="h"><span>Sets</span><span>Reps</span></div>
${rows.map(([i, n]) => { const name = i === 5 ? `<span data-if="!t.ex.swap">Goblet squat</span><span data-if="t.ex.swap">Front squat</span>` : n; return `<section${i === 4 ? ' data-if="!t.re.gone4"' : ""}><h2>${name}${i === 4 ? `<button class="rm" aria-label="Remove glute bridge" data-set="t.re.gone4=1">${icon("Trash2", 18)}</button>` : ""}</h2><div>${stp(`t.re.n${i}`, n, "sets", 8)}${stp(`t.re.r${i}`, n, "reps", 30)}</div></section>`; }).join("")}</div>
<button class="link" data-if="t.re.gone4" data-set="t.re.gone4=">Put glute bridge back</button>
<div class="foot"><a class="btn" href="#routine" data-back data-toast="Routine saved">Save routine</a></div>`,
    css: `h1{margin-bottom:14px!important}.tab{margin-top:14px}.h,section>div{display:grid;grid-template-columns:1fr 1fr;gap:10px}.h{font:500 14px/1 var(--text);color:var(--soft);text-align:center;padding-bottom:4px}section{border-top:2px solid var(--primary);padding:6px 0 12px}h2{display:flex;justify-content:space-between;align-items:center;min-height:40px;font:600 16px/1.3 var(--text)}.rm{width:44px;height:44px;display:grid;place-items:center;margin:-2px -10px -2px 0;text-align:center}
.st{display:flex;align-items:center;justify-content:space-between;border-radius:99px;background:var(--surface);min-height:52px;padding:0 4px}.st button{width:44px;height:44px;display:grid;place-items:center;text-align:center}.st b{font:600 24px/1 var(--text);font-variant-numeric:tabular-nums}`,
  };

  S.exercise = {
    html: `<div class="mov">${clip("goblet-squat", "Goblet squat")}<video data-a="training-clips/goblet-squat-v1.mp4" muted loop playsinline autoplay aria-label="Goblet squat, one full rep on a loop"></video>
<div class="over">${back("routine")}<a class="pill" href="#exercise-switch">${icon("Repeat", 18)}Switch</a></div></div>
<h1 class="t2">How to do a goblet squat</h1>
<ol class="cue"><li><b>1</b><p>Hold one dumbbell upright, close to your chest.</p></li><li><b>2</b><p>Sit down between your heels. Keep your chest tall.</p></li><li><b>3</b><p>Push the floor away and stand up all the way.</p></li></ol>
<div class="foot">${cap("4 sets of 10", "Last time 45 lb", "lift", "Start", 'data-set="t.lift.set=3;t.lift.done="')}</div>`,
    css: `.mov{position:relative;${bleed};background:var(--capsule);display:grid;border-radius:0 0 32px 32px;overflow:hidden}.mov>img,.mov>video{grid-area:1/1;width:100%;aspect-ratio:3/4;object-fit:cover}
.over{position:absolute;left:16px;right:16px;top:var(--top);display:flex;justify-content:space-between}.over .ib{background:var(--background)}.pill{display:flex;align-items:center;gap:8px;height:44px;padding:0 18px;border-radius:99px;background:var(--background);font:600 14px/1 var(--text)}
h1{margin-top:20px!important}.cue{margin-top:8px!important}.cue li{display:grid;grid-template-columns:52px 1fr;align-items:center;min-height:80px;border-bottom:1px solid var(--border)}.cue b{font:300 56px/1 var(--text);letter-spacing:-.05em}.cue p{font:500 16px/1.4 var(--text)}`,
  };

  S["exercise-switch"] = {
    over: "exercise",
    html: `<div class="top"><h1 class="t2">Switch exercise</h1>${close}</div>
<div class="vs" data-if="!t.ex.swap"><figure><figcaption>You have</figcaption>${clip("goblet-squat", "Goblet squat, one dumbbell at the chest")}<b>Goblet squat</b><small>One dumbbell</small></figure>
<figure class="new"><figcaption>You could do</figcaption>${db("front-squat", "Front squat, a dumbbell on each shoulder")}<b>Front squat</b><small>Two dumbbells</small></figure></div>
<div class="vs" data-if="t.ex.swap"><figure><figcaption>You have</figcaption>${db("front-squat", "Front squat, a dumbbell on each shoulder")}<b>Front squat</b><small>Two dumbbells</small></figure>
<figure class="new"><figcaption>You could do</figcaption>${clip("goblet-squat", "Goblet squat, one dumbbell at the chest")}<b>Goblet squat</b><small>One dumbbell</small></figure></div>
<p class="lab">Both train your legs. This changes the routine from now on. Past lifts stay the same.</p>
<a class="btn" href="#routine" data-if="!t.ex.swap" data-set="t.ex.swap=1;t.ex.page=exercise-switch" data-toast="Front squat is in your routine">Use front squat</a>
<a class="btn" href="#routine" data-if="t.ex.swap" data-set="t.ex.swap=;t.ex.page=exercise" data-toast="Goblet squat is back">Go back to goblet squat</a>`,
    css: `.top{margin-bottom:12px!important}.vs{display:grid;grid-template-columns:1fr 1fr;gap:10px}.vs figure{min-width:0}figcaption{font:500 14px/1 var(--text);color:var(--soft);margin-bottom:8px}.vs img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:20px}.new img{outline:4px solid var(--primary);outline-offset:-4px}.vs b{display:block;margin-top:10px;font:600 20px/1.15 var(--text);letter-spacing:-.02em}.vs small{font:500 14px/1.4 var(--text);color:var(--soft)}
p{margin:16px 0!important}`,
  };

  // ---------- Live lift ----------
  const lstp = (key, less, more, by, unit) => `<span class="stp"><button aria-label="${less}" data-step="${key}" data-by="-${by}" data-min="0">${icon("Minus", 20)}</button><b data-text="${key}" aria-label="${unit}"></b><button aria-label="${more}" data-step="${key}" data-by="${by}" data-max="999">${icon("Plus", 20)}</button></span>`;
  const done = (n, w, r) => `<li class="done"><b role="img" aria-label="Set ${n}, done">${icon("Check", 20)}</b><span>${w}</span><span>${r}</span></li>`;
  S.lift = {
    html: `<div class="top">${ib("train", "X", "Leave workout")}<b class="clk" data-clock="1450" data-dir="up">24:10</b><span class="two">${ib("music", "Music", "Workout music")}${ib("exercise", "CirclePlay", "Watch the movement", 'data-href="t.ex.page"')}</span></div>
<div class="clip"><span data-if="!t.ex.swap">${clip("goblet-squat", "Goblet squat, standing with one dumbbell at the chest")}</span><span data-if="t.ex.swap">${db("front-squat", "Front squat, a dumbbell on each shoulder")}</span></div>
<h1 data-if="!t.ex.swap">Goblet squat</h1><h1 data-if="t.ex.swap">Front squat</h1>
<div class="hd" aria-hidden="true"><span>Set</span><span>Weight, lb</span><span>Reps</span></div>
<ol class="rows">${done(1, 50, 10)}${done(2, 50, 10)}
<li class="now" data-if="t.lift.set=3"><b>3</b>${lstp("t.lift.w3", "Less weight", "More weight", 5, "pounds")}${lstp("t.lift.r3", "Fewer reps", "More reps", 1, "reps")}</li>
<li class="done" data-if="t.lift.set=4"><b role="img" aria-label="Set 3, done">${icon("Check", 20)}</b><span data-text="t.lift.w3"></span><span data-text="t.lift.r3"></span></li>
<li data-if="t.lift.set=3"><b>4</b><span data-text="t.lift.w4"></span><span data-text="t.lift.r4"></span></li>
<li class="now" data-if="t.lift.set=4"><b>4</b>${lstp("t.lift.w4", "Less weight", "More weight", 5, "pounds")}${lstp("t.lift.r4", "Fewer reps", "More reps", 1, "reps")}</li></ol>
<div class="foot"><div class="dock"><p data-if="t.lift.set=3"><span>Set 3 of 4</span><small>Last time 45 lb</small></p><p data-if="t.lift.set=4"><span>Set 4 of 4</span><small>Last one</small></p>
<a class="go" data-if="t.lift.set=3" href="#lift-rest" data-set="t.lift.set=4">Log set 3</a><a class="go" data-if="t.lift.set=4" href="#lift-effort">Log set 4</a></div></div>`,
    css: `.top{margin-bottom:12px!important}.two{display:flex;gap:8px}.clk{font:600 20px/1 var(--text);font-variant-numeric:tabular-nums;margin-left:52px}
.clip{height:232px;flex:1 1 232px;min-height:132px;position:relative;border-radius:32px;overflow:hidden}.clip span{position:absolute;inset:0}.clip img{width:100%;height:100%;object-fit:cover;object-position:50% 17%}
h1{margin:10px 0 6px!important;font:600 36px/1.02 var(--text);letter-spacing:-.035em}
.hd,.rows li{display:grid;grid-template-columns:24px 1fr 1fr;gap:8px;align-items:center;text-align:center}.hd{font:500 14px/1.2 var(--text);color:var(--soft)}.hd span:first-child,.rows li>b{text-align:left;font-size:14px}
.rows li{min-height:38px;font:500 16px/1 var(--text);color:var(--soft)}.rows li.done{color:var(--text-primary)}.rows li.now{min-height:64px;color:var(--text-primary)}
.stp{display:flex;align-items:center;justify-content:space-between;min-height:56px;border-radius:99px;background:var(--surface);padding:0 4px}.stp button{flex:none;width:44px;height:44px;border-radius:99px;display:grid;place-items:center;text-align:center}.stp b{font:600 26px/1 var(--text);letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.foot{padding-top:8px}.dock{margin:0;padding:14px 12px 12px}.dock p{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:0 8px 14px!important;font:600 20px/1.2 var(--text)}.dock small{font:500 14px/1.2 var(--text);color:var(--on-primary-muted)}.dock .go{min-height:60px}`,
  };

  S["lift-rest"] = {
    tone: "ice",
    html: `<div class="top">${ib("train", "X", "Leave workout")}<span class="who"><span data-if="!t.ex.swap">Goblet squat</span><span data-if="t.ex.swap">Front squat</span></span>${ib("music", "Music", "Workout music")}</div>
<h1>Rest</h1><p class="cd" data-clock="90" data-then="lift">1:30</p>
<div class="drain" aria-hidden="true"><i></i></div>
<div class="got"><p><small>Set 3 logged</small><b><span data-text="t.lift.w3"></span> lb × <span data-text="t.lift.r3"></span></b></p><p><small>Next, set 4</small><b><span data-text="t.lift.w4"></span> lb × <span data-text="t.lift.r4"></span></b></p></div>
<div class="foot"><a class="go calm" href="#lift">${icon("SkipForward", 20)}Skip rest</a></div>`,
    css: `.who{font:600 16px/1 var(--text)}h1{font:600 28px/1 var(--text);letter-spacing:-.03em;text-align:center;margin-top:24px!important}.cd{font:300 148px/1 var(--text);letter-spacing:-.06em;font-variant-numeric:tabular-nums;text-align:center;margin-top:12px!important}
.drain{height:16px;border-radius:99px;background:var(--background);overflow:hidden;margin-top:12px}.drain i{display:block;height:100%;width:var(--t,100%);background:var(--primary);border-radius:99px;transition:width 1s linear}
.got{margin-top:auto;padding-top:32px}.got p{display:flex;justify-content:space-between;align-items:baseline;gap:12px;border-top:2px solid var(--primary);padding:14px 0 26px!important}.got small{font:600 14px/1.3 var(--text)}.got b{font:500 32px/1 var(--text);letter-spacing:-.035em;white-space:nowrap}
.foot .go{margin:0 8px;min-height:64px}`,
  };

  const words = ["Very easy", "Very easy", "Easy", "Easy", "Steady", "Steady", "Hard", "Hard", "Very hard", "All you had"];
  S["lift-effort"] = {
    over: "lift",
    html: `<div class="top"><h1 class="t2">How hard was that?</h1>${close}</div>
<div class="nums">${words.map((w, i) => `<a class="n${i + 1}" href="#lift-finish" data-set="t.lift.effort=${i + 1};t.lift.done=1" aria-label="${i + 1}, ${w.toLowerCase()}">${i + 1}</a>`).join("")}</div>
<p class="ends"><span>1 is very easy</span><span>10 is all you had</span></p>
<a class="btn soft" href="#lift-finish" data-set="t.lift.effort=;t.lift.done=1">Skip this</a>`,
    css: `.top{margin-bottom:16px!important;gap:16px}.nums{display:grid;grid-template-columns:repeat(5,1fr);gap:8px}.nums a{display:grid;place-items:center;height:88px;border-radius:20px;background:var(--surface);font:300 40px/1 var(--text);letter-spacing:-.05em}.nums a:active{background:var(--primary);color:var(--on-primary)}.nums .n9,.nums .n10{background:var(--primary);color:var(--on-primary)}.nums .n7,.nums .n8{background:var(--border)}
.ends{display:flex;justify-content:space-between;margin:12px 0 20px!important;font:500 14px/1.2 var(--text);color:var(--soft)}`,
  };

  S["lift-finish"] = {
    tone: "yel",
    html: `<div class="top"><span class="lab">Saturday, 40 minutes</span>${ib("train", "X", "Close")}</div>
<h1 class="t2">Workout done</h1>
<div class="total"><p>7,460</p><span>pounds lifted in all</span></div>
<ul class="by"><li><span>Romanian deadlift</span><b>1,800</b></li><li><span>Split squat</span><b>720</b></li><li><span>Sumo deadlift</span><b>1,500</b></li><li><span>Glute bridge</span><b>1,440</b></li><li><span data-if="!t.ex.swap">Goblet squat</span><span data-if="t.ex.swap">Front squat</span><b>2,000</b></li></ul>
<p class="eff" data-if="t.lift.effort!=">You rated it <b data-text="t.lift.effort"></b> out of 10.</p>
<div class="foot"><a class="btn" href="#train">Go back to Train</a><a class="btn white" href="#train-history">See history</a></div>`,
    css: `.total{container-type:inline-size;margin-top:24px}.total p{font:300 37cqw/.9 var(--text);letter-spacing:-.065em;margin-left:-4px!important;font-variant-numeric:tabular-nums}.total span{display:block;margin-top:8px;font:600 20px/1.2 var(--text)}
.by{margin-top:28px!important}.by li{display:flex;justify-content:space-between;align-items:center;min-height:44px;border-top:2px solid var(--primary);font:500 16px/1.2 var(--text)}.by b{font:600 20px/1 var(--text);font-variant-numeric:tabular-nums}.eff{margin-top:14px!important;font:500 16px/1.4 var(--text)}.foot .white{margin-top:8px}`,
  };

  // ---------- Runs and rides ----------
  const strip = [["S", "20", 0], ["M", "21", 0], ["T", "22", 0], ["W", "23", 4.6], ["T", "24", 2.4], ["F", "25", 5.6], ["S", "26", -1]];
  S["train-runs"] = {
    html: `<div class="top">${back("train")}<a class="chip" href="#run-log">${icon("Plus", 18)}Log one</a></div>
<h1 class="lab">Runs and rides</h1>
<p class="big">12.6</p><p class="unit">miles this week</p>
<ol class="strip7">${strip.map(([d, n, m]) => `<li class="${m > 0 ? "ran" : m < 0 ? "today" : ""}"><span>${d}</span><b>${n}</b><small>${m > 0 ? m : m < 0 ? "due" : ""}</small></li>`).join("")}</ol>
<p class="just" data-if="t.rl.saved">${icon("Check", 20)}<span>Logged: <span data-text="t.rl.miles"></span> mile <span data-text="t.rl.kind"></span>, <span data-text="t.rl.min"></span> minutes</span></p>
<ul class="more"><li><a href="#endurance"><b>10K plan</b><small>Week 3 of 6</small></a></li><li><a href="#routes"><b>Your routes</b><small>4 saved</small></a></li><li><a href="#intervals"><b>Intervals</b><small>8 rounds</small></a></li><li><a href="#activity-share"><b>Share a run</b><small>You pick what shows</small></a></li></ul>
<div class="foot">${cap("Easy run today", "4 miles planned", "run", "Start run")}${nav("train")}</div>`,
    css: `.top{margin-bottom:12px!important}.big{font:300 148px/.86 var(--text);letter-spacing:-.06em;margin:10px 0 0 -8px!important;font-variant-numeric:tabular-nums}.unit{font:600 20px/1.2 var(--text);margin-top:10px!important}
.strip7{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:24px!important}.strip7 li{display:grid;justify-items:center;gap:8px;padding:12px 0 10px;border-radius:99px;background:var(--surface);min-width:0}.strip7 span{font:500 12px/1 var(--text);color:var(--soft)}.strip7 b{font:600 16px/1 var(--text)}.strip7 small{font:600 14px/1 var(--text);min-height:14px}
.strip7 .ran{background:var(--primary);color:var(--on-primary)}.strip7 .ran span{color:var(--on-primary-muted)}.strip7 .today{background:var(--background);border:2px dashed var(--text-muted)}
.just{display:flex;gap:10px;align-items:center;margin-top:12px!important;min-height:48px;padding:8px 18px!important;border-radius:20px;background:var(--ice);font:600 14px/1.3 var(--text)}
.more{margin-top:20px!important}.more a{display:flex;justify-content:space-between;align-items:center;min-height:64px;border-top:1px solid var(--border);gap:12px}.more b{font:600 20px/1.2 var(--text);letter-spacing:-.02em}.more small{font:500 14px/1.2 var(--text);color:var(--soft);text-align:right}`,
  };

  S.run = {
    html: `<div class="top">${ib("train-runs", "ChevronDown", "Keep running and go back", "data-back")}<b class="name">Easy run</b><span class="gps">GPS on</span></div>
<h1 class="lab">Distance</h1><p class="dist">2.41</p>
<div class="bar" style="--v:60%"><i></i></div><p class="ends"><span>of 4 miles</span><span>1.59 to go</span></p>
<dl class="two"><div><dt>Pace</dt><dd>8:42<small>min per mile</small></dd></div><div><dt>Heart rate</dt><dd>148<small>bpm</small></dd></div></dl>
<div class="foot"><div class="dock"><p>${icon("Footprints", 20)}Running</p><b data-clock="1258" data-dir="up">20:58</b><a class="go calm" href="#run-paused">${icon("Pause", 20)}Pause</a></div></div>`,
    css: `.top{margin-bottom:8px!important}.name{font:600 20px/1 var(--text);letter-spacing:-.02em}.gps{font:500 14px/1 var(--text);color:var(--soft);min-width:44px;text-align:right}
.dist{font:300 136px/.86 var(--text);letter-spacing:-.055em;margin:6px 0 0 -8px!important;font-variant-numeric:tabular-nums}.bar{margin-top:14px}.ends{display:flex;justify-content:space-between;margin-top:10px!important;font:500 16px/1.2 var(--text);color:var(--soft)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px!important}.two div{background:var(--surface);border-radius:32px;padding:12px 18px}.two dt{font:600 14px/1 var(--text)}.two dd{font:300 48px/1 var(--text);letter-spacing:-.06em;margin-top:8px!important}.two small{display:block;margin-top:4px;font:500 14px/1.2 var(--text);letter-spacing:0}
.foot{flex:1;display:flex;flex-direction:column;padding-top:12px}.dock{flex:1;display:flex;flex-direction:column;margin:0;padding:16px 12px 12px}.dock p{display:flex;gap:10px;align-items:center;padding:0 8px!important;font:600 16px/1 var(--text)}.dock b{display:block;margin:auto 0;padding:6px 6px 8px;font:300 88px/1 var(--text);font-size:clamp(88px,13vh,112px);letter-spacing:-.05em;font-variant-numeric:tabular-nums}.dock .go{min-height:64px}`,
  };

  S["run-paused"] = {
    tone: "black",
    html: `<div class="top">${back("run", "Back to run")}<span class="lab">Easy run</span><span class="sp"></span></div>
<h1>Paused</h1><p class="time">20:58</p><p class="sub">2.41 miles so far, 8:42 a mile</p>
<div class="foot"><a class="go" href="#run" data-back>${icon("Play", 24)}Keep running</a><a class="end" href="#run-finish">${icon("Square", 20)}Finish and save</a></div>`,
    css: `.sp{width:44px}h1{margin-top:24%!important;font:600 28px/1 var(--text);letter-spacing:-.03em}.time{font:300 128px/1 var(--text);letter-spacing:-.06em;margin-left:-6px!important;font-variant-numeric:tabular-nums}.sub{font:500 16px/1.4 var(--text);color:var(--soft)}
.foot .go{min-height:112px;border-radius:32px;margin:0 8px;font-size:24px}.end{display:flex;align-items:center;justify-content:center;gap:10px;min-height:80px;margin:8px 8px 0;border-radius:32px;background:var(--track);font:600 20px/1 var(--text)}`,
  };

  S["run-finish"] = {
    html: `<div class="top">${ib("train-runs", "X", "Close")}<span class="chip">${icon("Check", 18)}Saved</span></div>
<h1 class="lab">Run saved</h1>
<p class="d">2.41<small>mi</small></p>
<dl class="tri"><div><dt>Time</dt><dd>20:58</dd></div><div><dt>Pace</dt><dd>8:42</dd></div><div><dt>Heart rate</dt><dd>148</dd></div></dl>
<h2 class="t3">Splits</h2>
<ol class="splits"><li><span>Mile 1</span><b>8:46</b><i style="--v:96%"></i></li><li class="best"><span>Mile 2</span><b>8:38</b><i style="--v:100%"></i></li><li><span>Last 0.41</span><b>3:34</b><i style="--v:41%"></i></li></ol>
<p class="lab">A longer bar means a faster or longer split. Mile 2 was your fastest.</p>
<div class="foot"><a class="btn" href="#activity-share">${icon("Share2", 20)}Share this run</a><a class="btn soft" href="#train-runs">Close this run</a></div>`,
    css: `.top{margin-bottom:12px!important}.d{font:300 120px/.95 var(--text);letter-spacing:-.06em;margin-left:-6px!important}.d small{font:600 20px/1 var(--text);letter-spacing:0;margin-left:8px}
.tri{display:grid;grid-template-columns:repeat(3,1fr);border-block:2px solid var(--primary);margin:14px 0 24px!important;padding:12px 0}.tri dt{font:500 14px/1.2 var(--text);color:var(--soft)}.tri dd{font:600 24px/1.2 var(--text);letter-spacing:-.02em}
.splits{margin:12px 0!important}.splits li{display:grid;grid-template-columns:1fr auto;gap:8px;padding:8px 0}.splits span{font:500 16px/1.2 var(--text)}.splits b{font:600 16px/1.2 var(--text);font-variant-numeric:tabular-nums}.splits i{grid-column:1/-1;height:20px;width:var(--v);border-radius:99px;background:var(--border)}.splits .best i{background:var(--yellow)}.foot .soft{margin-top:8px}`,
  };

  const pick = (key, vals) => vals.map(([v, l]) => `<button data-set="${key}=${v}" data-on="${key}=${v}">${l}</button>`).join("");
  const gap = (key, label, by, min, max) => `<span class="num"><button aria-label="Less ${label}" data-step="${key}" data-by="-${by}" data-min="${min}">${icon("Minus", 20)}</button><b data-text="${key}"></b><button aria-label="More ${label}" data-step="${key}" data-by="${by}" data-max="${max}">${icon("Plus", 20)}</button></span>`;
  S["run-log"] = {
    html: `<div class="top">${back("train-runs")}<h1 class="lab">Log a run or ride</h1><span class="sp"></span></div>
<div class="say"><div>I went for a</div><div class="seg">${pick("t.rl.kind", [["run", "run"], ["ride", "ride"]])}</div>
<div>of ${gap("t.rl.miles", "miles", 1, 1, 100)} miles</div><div>in ${gap("t.rl.min", "minutes", 1, 1, 600)} minutes,</div>
<div class="seg">${pick("t.rl.day", [["today", "today"], ["yesterday", "yesterday"]])}</div><div>It felt</div><div class="seg">${pick("t.rl.felt", [["easy", "easy"], ["steady", "steady"], ["hard", "hard"]])}</div></div>
<div class="foot"><a class="btn" href="#train-runs" data-set="t.rl.saved=1" data-toast="Saved">Save it</a></div>`,
    css: `.sp{width:44px}.say{flex:1;display:flex;flex-direction:column;justify-content:space-evenly;gap:10px;margin-top:8px;font:600 28px/1.2 var(--text);letter-spacing:-.03em}.say>div{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.seg button{min-height:52px;padding:0 20px;border-radius:99px;border:2px dashed var(--border);font:600 24px/1 var(--text);color:var(--text-muted)}.seg [aria-pressed=true]{border:2px solid var(--primary);background:var(--primary);color:var(--on-primary)}
.num{display:inline-flex;align-items:center;border-bottom:4px solid var(--primary);padding-bottom:4px}.num button{width:44px;height:44px;border-radius:99px;background:var(--surface);display:grid;place-items:center;text-align:center}.num b{min-width:64px;text-align:center;font:300 48px/1 var(--text);letter-spacing:-.05em}`,
  };

  const ivCss = `.top{margin-bottom:0!important}.ph{flex:1 0 auto;display:flex;flex-direction:column;margin:12px -16px 0;position:relative;min-height:400px}
.fill{position:absolute;left:0;right:0;bottom:0;height:var(--t,100%);background:var(--track);border-top:6px solid var(--yellow);transition:height 1s linear}.rest .fill{background:var(--background);border-color:var(--primary)}
.in1{position:relative;flex:1;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:24px 16px}h1{font:600 40px/1 var(--text);letter-spacing:-.035em}.cd{font:300 152px/1 var(--text);letter-spacing:-.06em;font-variant-numeric:tabular-nums}.in1 span{font:600 20px/1.3 var(--text)}
.foot{background:none;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding-top:12px}.foot>*+*{margin-top:0!important}.foot .btn,.foot .go{margin:0;min-height:64px;padding:0 12px}`;
  const iv = (title, sub, secs, then, rest) => ({
    tone: rest ? "ice" : "black",
    html: `<div class="top">${ib("train-runs", "X", "Stop intervals", 'data-set="t.iv.paused="')}<span class="lab">Intervals</span>${ib("music", "Music", "Workout music")}</div>
<div class="ph${rest ? " rest" : ""}"><i class="fill"></i><div class="in1"><h1>${title}</h1><p class="cd" data-clock="${secs}" data-then="${then}" data-while="!t.iv.paused">${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}</p><span>${sub}</span></div></div>
<div class="foot"><button class="go calm" data-toggle="t.iv.paused"><span data-if="!t.iv.paused">Pause</span><span data-if="t.iv.paused">Resume</span></button><a class="go calm" href="#${then}">Skip ahead</a></div>`,
    css: ivCss,
  });
  S.intervals = iv("Run hard", "Round 3 of 8. Next, walk.", 60, "intervals:rest");
  S["intervals:rest"] = iv("Walk", "Catch your breath. Round 4 is next.", 90, "intervals:four", true);
  S["intervals:four"] = iv("Run hard", "Round 4 of 8. Halfway there.", 60, "train-runs");

  const en = [[13, "3 runs", "Easy miles to start"], [15, "4 runs", "One longer run of 5 miles"], [17, "4 runs", "Long run of 5.5 miles"], [19, "4 runs", "First run with faster bursts"], [21, "4 runs", "Long run of 7 miles"], [12, "3 runs", "Rest up, then run your 10K"]];
  const max = 21;
  S.endurance = {
    html: `<div class="top">${back("train-runs")}<span class="lab">Race day January 17</span></div>
<h1 class="t1">10K plan</h1><p class="lab">Miles each week</p>
<div class="cols">${en.map(([m], i) => `<button class="${i < 2 ? "past" : i === 2 ? "now" : ""}" data-set="t.en.week=${i + 1}" data-on="t.en.week=${i + 1}" aria-label="Week ${i + 1}, ${m} miles"><b>${m}</b><i style="--v:${Math.round(m / max * 100)}%"></i><small>${i + 1}</small></button>`).join("")}</div>
${en.map(([m, r, t], i) => `<div class="wk" data-if="t.en.week=${i + 1}"><h2 class="t3">Week ${i + 1}: ${m} miles in ${r}</h2><p>${t}.</p></div>`).join("")}
<div class="foot">${cap("Today", "Easy run, 4 miles", "run", "Start run")}</div>`,
    css: `h1+p{margin-top:8px!important}.cols{display:grid;grid-template-columns:repeat(6,1fr);gap:4px;height:300px;margin-top:20px}.cols button{display:flex;flex-direction:column;align-items:stretch;text-align:center;min-width:0;height:100%}.cols b{margin-top:auto;font:500 20px/1.6 var(--text);letter-spacing:-.03em}.cols i{display:block;height:calc(var(--v) * .76);min-height:8px;border-radius:12px;background:var(--border)}.cols small{display:grid;place-items:center;height:36px;margin-top:8px;border-radius:99px;font:600 14px/1 var(--text)}
.cols .past i{background:var(--primary)}.cols .now i{background:var(--background);border:3px solid var(--primary)}.cols [aria-pressed=true] small{background:var(--primary);color:var(--on-primary)}.wk{margin-top:24px;border-top:1px solid var(--border);padding-top:18px}.wk p{margin-top:6px!important;color:var(--soft)}`,
  };

  const rt = [["river", "River loop", "5.1", "146", "Flat by the water"], ["hill", "Hill repeats", "3.2", "388", "Short and steep"], ["park", "Park out and back", "4.0", "92", "Good for easy days"], ["long", "Long Sunday", "6.2", "240", "Two steady climbs"]];
  const rtList = (arr, lead) => arr.map(([k, n, mi, ft, note]) => `<li><button data-set="t.rt.pick=${k}" data-on="t.rt.pick=${k}"><span class="fig">${lead === "climb" ? `${ft}<small>ft up</small>` : `${mi}<small>mi</small>`}</span><span class="nm"><b>${n}</b><small>${lead === "climb" ? `${mi} miles` : `${ft} ft of climbing`}. ${note}.</small></span></button></li>`).join("");
  S.routes = {
    html: `<div class="top">${back("train-runs")}<a class="chip" href="#route-import">${icon("Download", 18)}Import</a></div>
<h1 class="t1">Your routes</h1><p class="lab">Private to your account</p>
<div class="sort">${[["distance", "By distance"], ["climb", "By climb"]].map(([k, l]) => `<button class="chip" data-set="t.rt.sort=${k}" data-on="t.rt.sort=${k}">${l}</button>`).join("")}</div>
<p class="new" data-if="t.ri.saved"><b>Creek trail</b> added: 4.6 miles, 118 ft.</p>
<ul class="list" data-if="t.rt.sort=distance">${rtList([rt[3], rt[0], rt[2], rt[1]], "distance")}</ul>
<ul class="list" data-if="t.rt.sort=climb">${rtList([rt[1], rt[3], rt[0], rt[2]], "climb")}</ul>
<div class="foot"><a class="btn" data-if="t.rt.pick!=" href="#run">Run this route</a></div>`,
    css: `h1+p{margin-top:6px!important}.sort{display:flex;gap:8px;margin:16px 0 8px}.new{padding:12px 16px!important;border-radius:20px;background:var(--ice);font:500 14px/1.4 var(--text)}
.list button{display:grid;grid-template-columns:136px minmax(0,1fr);gap:8px;align-items:center;width:100%;min-height:104px;border-bottom:1px solid var(--border)}.fig{font:300 64px/1 var(--text);letter-spacing:-.06em;font-variant-numeric:tabular-nums}.fig small{display:block;font:600 14px/1 var(--text);letter-spacing:0;margin-top:2px}.nm b{display:block;font:600 20px/1.2 var(--text);letter-spacing:-.02em}.nm small{display:block;margin-top:4px;font:500 14px/1.35 var(--text);color:var(--soft)}
.list [aria-pressed=true]{background:var(--primary);color:var(--on-primary);border-radius:20px;padding:0 14px}.list [aria-pressed=true] small{color:var(--on-primary-muted)}`,
  };

  S["route-import"] = {
    html: `<div class="top">${back("routes")}<span class="lab">Nothing saved yet</span></div>
<h1 class="t2">Import a route</h1>
<div class="file">${icon("FileText", 28)}<p><b>creek-trail.gpx</b><small>48 KB, made December 19</small></p></div>
<h2 class="lab">What we found in it</h2>
<dl class="facts"><div><dt>Distance</dt><dd>4.6<small>mi</small></dd></div><div><dt>Climb</dt><dd>118<small>ft</small></dd></div><div><dt>Points</dt><dd>1,204</dd></div><div><dt>Time</dt><dd>41:30</dd></div></dl>
<label class="nm"><span class="lab">Route name</span><input class="in" data-key="t.ri.name" placeholder="Creek trail"></label>
<p class="lab">Only you can see this route. Nothing is shared.</p>
<div class="foot"><a class="btn" href="#routes" data-back data-set="t.ri.saved=1" data-toast="Route saved">Save route</a><a class="btn soft" href="#routes" data-back>Cancel</a></div>`,
    css: `.file{display:flex;gap:14px;align-items:center;margin:20px 0;border:2px dashed var(--border);border-radius:20px;padding:20px}.file b{display:block;font:600 20px/1.2 var(--text);letter-spacing:-.02em;overflow-wrap:anywhere}.file small{font:500 14px/1.4 var(--text);color:var(--soft)}
.facts{display:grid;grid-template-columns:1fr 1fr;margin:8px 0 18px!important}.facts div{border-top:2px solid var(--primary);padding:10px 0 16px}.facts div:nth-child(even){padding-left:12px}.facts dt{font:500 14px/1.2 var(--text);color:var(--soft)}.facts dd{font:300 48px/1.1 var(--text);letter-spacing:-.05em}.facts small{font:600 14px/1 var(--text);letter-spacing:0;margin-left:4px}
.nm span{display:block;margin-bottom:6px}.nm+p{margin-top:12px!important}.foot .soft{margin-top:8px}`,
  };

  const fields = [["distance", "Distance", "2.41 mi"], ["time", "Time", "20:58"], ["pace", "Pace", "8:42 a mile"], ["date", "Date", "December 26"], ["effort", "Effort", "6 out of 10"], ["route", "Route name", "Creek trail"]];
  S["activity-share"] = {
    over: "run-finish",
    html: `<div class="top"><h1 class="t2">Share this activity</h1>${close}</div>
<div class="see"><small>People will see</small><p><b>Easy run</b>${fields.map(([k, , v]) => `<span data-if="t.as.${k}">${v}</span>`).join("")}</p></div>
<ul class="f">${fields.map(([k, l, v]) => `<li><span><b>${l}</b><small>${v}</small></span><button class="sw" aria-label="Show ${l.toLowerCase()}" data-toggle="t.as.${k}" data-on="t.as.${k}=1"></button></li>`).join("")}</ul>
<p class="lab">Your map, heart rate and weight are never shared.</p>
<button class="btn" data-if="!t.as.shared" data-set="t.as.shared=1" data-toast="Shared">Share it</button>
<button class="btn bad" data-if="t.as.shared" data-set="t.as.shared=" data-toast="Sharing stopped">Stop sharing</button>`,
    css: `.top{margin-bottom:14px!important;gap:12px}.see{background:var(--capsule);color:var(--on-primary);border-radius:20px;padding:14px 18px}.see small{font:500 14px/1 var(--text);color:var(--on-primary-muted)}.see p{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:8px!important;font:600 16px/1.4 var(--text)}.see b{flex-basis:100%;font:600 24px/1.1 var(--text);letter-spacing:-.03em}
.f{margin:6px 0!important}.f li{display:flex;justify-content:space-between;align-items:center;min-height:52px;border-bottom:1px solid var(--border)}.f b{font:600 16px/1.2 var(--text)}.f small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}.lab{margin-bottom:12px!important}.btn{width:100%}`,
  };

  // ---------- Food and training ----------
  const nrg = [["Sun 20", "2,010", "2,150", 0], ["Mon 21", "2,420", "2,240", 1], ["Tue 22", "2,510", "2,190", 1], ["Wed 23", "2,640", "2,260", 1], ["Thu 24", "2,300", "2,330", 1], ["Fri 25", "2,720", "2,410", 1]];
  S["nutrition-review"] = {
    html: `<div class="top">${back("train")}<a class="chip" href="#burn">See the estimate</a></div>
<h1 class="t2">Food and training</h1><p class="lab">The last six full days, in kcal</p>
<div class="pair"><div><span>Burned a day</span><b>2,433</b></div><div class="eat"><span>Eaten a day</span><b>2,263</b></div></div>
<table><thead><tr><th>Day</th><th>Burned</th><th>Eaten</th></tr></thead><tbody>${nrg.map(([d, b, e, w]) => `<tr><th>${d}${w ? `<small>Trained</small>` : `<small>Rest</small>`}</th><td>${b}</td><td>${e}</td></tr>`).join("")}</tbody></table>
<p class="lab">Burned is an estimate. Your target only changes when you say yes.</p>
<div class="foot"><a class="btn" href="#targets">See your targets</a></div>`,
    css: `h1+p{margin-top:6px!important}.pair{display:grid;grid-template-columns:1fr 1fr;margin:18px -16px 16px}.pair div{padding:18px 16px;background:var(--capsule);color:var(--on-primary)}.pair .eat{background:var(--surface);color:var(--text-primary)}.pair span{font:600 14px/1 var(--text)}.pair b{display:block;margin-top:10px;font:300 56px/1 var(--text);letter-spacing:-.06em}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}thead th{font:500 14px/1 var(--text);color:var(--soft);text-align:right;padding-bottom:6px}thead th:first-child,tbody th{text-align:left}tbody tr{border-top:1px solid var(--border)}tbody th{padding:8px 0;font:600 16px/1.2 var(--text)}tbody small{display:block;font:500 12px/1.3 var(--text);color:var(--soft)}td{text-align:right;font:500 20px/1 var(--text)}table+p{margin-top:12px!important}`,
  };

  // ---------- Coach ----------
  S["coach-corner"] = {
    html: `<div class="top">${back("train")}<span class="lab">Coaching</span></div>
<h1 class="lab">Your coach</h1>
<div data-if="t.ci.joined"><p class="lab">You joined Nora.</p></div>
<blockquote>“Go a bit lighter on the last set today and keep your chest up.”</blockquote>
<div class="by"><span class="av">N</span><p><b>Nora</b><small>Today, 7:40 AM, 0:48</small></p>
<button class="play" aria-label="Play or pause Nora's note" data-toggle="t.cc.playing"><span data-if="!t.cc.playing">${icon("Play", 24)}</span><span data-if="t.cc.playing">${icon("Pause", 24)}</span></button></div>
<p class="lab" data-if="t.cc.playing">Playing Nora's note</p>
<div class="you"><h2 class="t3">You coach Maya</h2><p data-if="!t.cn.sent">No note sent today.</p><p data-if="t.cn.sent">Your note to Maya is sent.</p><a class="btn" href="#coach-note">${icon("Mic", 20)}Record a note</a></div>
<a class="link" href="#coach-invite">Open a coach invite</a><div class="foot"></div>`,
    css: `blockquote{margin:12px 0 24px;font:600 40px/1.08 var(--text);letter-spacing:-.04em;text-wrap:balance}
.by{display:flex;gap:12px;align-items:center}.av{width:52px;height:52px;border-radius:99px;background:var(--ice);display:grid;place-items:center;font:600 20px/1 var(--text)}.by p{flex:1}.by b{display:block;font:600 16px/1.2 var(--text)}.by small{font:500 14px/1.4 var(--text);color:var(--soft)}.play{width:64px;height:64px;border-radius:99px;background:var(--primary);color:var(--on-primary);display:grid;place-items:center;text-align:center}.play span{display:grid;place-items:center}.by+p{margin-top:10px!important}
.you{margin:32px 0 8px;background:var(--surface);border-radius:32px;padding:20px 16px 16px}.you p{margin:4px 0 16px!important;color:var(--soft)}.link{align-self:flex-start}`,
  };

  S["coach-note"] = {
    tone: "black",
    html: `<div class="top">${ib("coach-corner", "X", "Close", 'data-back data-set="t.cn.rec="')}<span class="lab">To Maya</span><span class="sp"></span></div>
<h1>Record a note</h1>
<p class="len" data-clock="0" data-dir="up" data-while="t.cn.rec=on">0:00</p>
<p class="st" data-if="t.cn.rec=">Up to 3 minutes. You can listen before you send it.</p><p class="st" data-if="t.cn.rec=on">Recording. Speak now.</p><p class="st" data-if="t.cn.rec=done">Stopped. Nothing is sent yet.</p>
<ul class="ask"><li>What should they feel?</li><li>One thing to watch for</li><li>How hard should it feel?</li></ul>
<div class="foot"><button class="rec" data-if="t.cn.rec=" data-set="t.cn.rec=on">${icon("Mic", 24)}Start recording</button><button class="rec" data-if="t.cn.rec=on" data-set="t.cn.rec=done">${icon("Square", 22)}Stop</button>
<button class="hear" data-if="t.cn.rec=done" data-toggle="t.cn.play"><span data-if="!t.cn.play">Play it back</span><span data-if="t.cn.play">Pause playback</span></button>
<a class="rec" data-if="t.cn.rec=done" href="#coach-corner" data-back data-set="t.cn.sent=1;t.cn.rec=;t.cn.play=" data-toast="Sent to Maya">${icon("Send", 22)}Send to Maya</a><a class="again" data-if="t.cn.rec=done" href="#coach-corner" data-back data-set="t.cn.rec=">Delete this note</a></div>`,
    css: `.sp{width:44px}h1{font:600 28px/1 var(--text);letter-spacing:-.03em;text-align:center;margin-top:28px!important}.len{font:300 148px/1.1 var(--text);letter-spacing:-.06em;text-align:center;font-variant-numeric:tabular-nums}.st{text-align:center;color:var(--soft);min-height:48px}
.ask{margin-top:32px!important}.ask li{min-height:52px;display:flex;align-items:center;border-top:1px solid var(--track);font:600 20px/1.2 var(--text);letter-spacing:-.02em}
.rec{display:flex;align-items:center;justify-content:center;gap:12px;width:calc(100% - 16px);margin:0 8px;min-height:72px;border-radius:99px;background:var(--yellow);color:var(--text-primary)!important;font:600 20px/1 var(--text)}.hear{display:block;width:calc(100% - 16px);margin:0 8px 8px;min-height:56px;border-radius:99px;background:var(--track);text-align:center;font:600 16px/1 var(--text)}.again{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;font:600 16px/1 var(--text)}`,
  };

  S["coach-invite"] = {
    html: `<div class="top">${back("coach-corner")}<span class="lab">Coach invite</span></div>
<span class="av">N</span><h1>Join as a client</h1><p class="who">Nora invited you to voice coaching. You get voice notes about what you train today and why.</p>
<div class="see"><h2>Nora will see</h2><p>${icon("Check", 22)}Whether you listened</p></div>
<div class="see no"><h2>Nora will not see</h2><p>${icon("X", 22)}Your meals</p><p>${icon("X", 22)}Your weight and health data</p><p>${icon("X", 22)}Your workouts</p></div>
<p class="lab">You can end it at any time.</p>
<div class="foot"><a class="btn" href="#coach-corner" data-back data-set="t.ci.joined=1" data-toast="You joined Nora">Join Nora</a><a class="btn soft" href="#coach-corner" data-back data-set="t.ci.joined=">No, thanks</a></div>`,
    css: `.av{width:88px;height:88px;border-radius:99px;background:var(--ice);display:grid;place-items:center;font:600 40px/1 var(--text)}h1{margin-top:16px!important;font:600 40px/1.02 var(--text);letter-spacing:-.035em}.who{margin-top:10px!important;color:var(--soft)}
.see{margin-top:22px;border-top:2px solid var(--primary);padding-top:10px}.see h2{font:600 14px/1.2 var(--text);margin-bottom:4px}.see p{display:flex;gap:12px;align-items:center;min-height:40px;font:600 20px/1.2 var(--text);letter-spacing:-.02em}.no{border-color:var(--border)}.see+.lab{margin-top:12px!important}.foot .soft{margin-top:8px}`,
  };

  // ---------- Gear and music ----------
  const gear = [["db", "Two dumbbells", "15 to 50 lb"], ["mat", "A mat", "For bridges"], ["water", "Water", "A full bottle"], ["towel", "A towel", "Small is fine"], ["shoes", "Flat shoes", "Or bare feet"]];
  S.gear = {
    html: `<div class="top">${back("routine")}<button class="chip" data-set="t.gr.db=;t.gr.mat=;t.gr.water=;t.gr.towel=;t.gr.shoes=">Clear ticks</button></div>
<h1 class="t1">What you need</h1><p class="lab">For lower body. Tap each as you grab it.</p>
<ul class="pack">${gear.map(([k, n, s]) => `<li><button data-toggle="t.gr.${k}" data-on="t.gr.${k}=1"><span><b>${n}</b><small>${s}</small></span><i>${icon("Check", 24)}</i></button></li>`).join("")}</ul>
<p class="all" data-if="t.gr.db & t.gr.mat & t.gr.water & t.gr.towel & t.gr.shoes">All packed.</p>
<div class="foot">${cap("Lower body", "5 moves, 40 min", "lift", "Start", 'data-set="t.lift.set=3;t.lift.done="')}</div>`,
    css: `h1+p{margin-top:8px!important}.pack{margin-top:20px!important}.pack button{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;min-height:80px;border-bottom:1px solid var(--border)}.pack b{display:block;font:600 28px/1.15 var(--text);letter-spacing:-.035em}.pack small{font:500 14px/1.4 var(--text);color:var(--soft)}.pack i{flex:none;width:44px;height:44px;border-radius:99px;border:2px solid var(--primary);display:grid;place-items:center;color:var(--background)}.pack [aria-pressed=true] i{background:var(--primary);color:var(--on-primary)}.pack [aria-pressed=true] b{text-decoration:line-through;color:var(--text-muted)}
.all{margin-top:16px!important;padding:14px 18px!important;border-radius:20px;background:var(--yellow);font:600 16px/1.3 var(--text)}`,
  };

  const mixes = [["warm", "Warm up", 124, "Soft Start"], ["heavy", "Heavy", 120, "Low Ceiling"], ["iron", "Iron", 119, "Cold Rack"], ["drive", "Drive", 120, "Long Stairs"], ["sprint", "Sprint", 170, "Quick Copper"], ["calm", "Cool down", 80, "Slow Porch"]];
  S.music = {
    over: "lift",
    tone: "black",
    html: `<div class="top"><h1 class="lab">Workout music</h1>${close}</div>
${mixes.map(([k, n, bpm, track]) => `<div class="now" data-if="t.mu.mix=${k}"><small>Playing from ${n.toLowerCase()}</small><h2>${track}</h2><p><b>${bpm}</b><span>beats a minute</span></p></div>`).join("")}
<button class="pp" aria-label="Play or pause" data-toggle="t.mu.on"><span data-if="t.mu.on">${icon("Pause", 24)}Pause</span><span data-if="!t.mu.on">${icon("Play", 24)}Play</span></button>
<div class="mix">${mixes.map(([k, n, bpm]) => `<button data-set="t.mu.mix=${k};t.mu.on=1" data-on="t.mu.mix=${k}"><b>${n}</b><small>${bpm}</small></button>`).join("")}</div>
<p class="lab">Music gets quiet for rest and for your coach.</p>`,
    css: `.top{margin-bottom:8px!important}.now small{display:block;font:500 14px/1.4 var(--text);color:var(--on-primary-muted)}.now h2{font:600 40px/1 var(--text);letter-spacing:-.035em}.now p{display:flex;align-items:flex-end;gap:12px}.now b{font:300 128px/1 var(--text);letter-spacing:-.06em;margin-left:-6px}.now span{font:500 16px/1.2 var(--text);color:var(--on-primary-muted);padding-bottom:22px}
.pp{display:block;width:100%;min-height:60px;border-radius:99px;background:var(--on-primary);color:var(--text-primary);font:600 16px/1 var(--text)}.pp span{display:flex;gap:10px;justify-content:center;align-items:center}
.mix{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:16px 0 14px}.mix button{min-height:72px;border-radius:20px;background:var(--track);padding:0 12px}.mix b{display:block;font:600 14px/1.2 var(--text)}.mix small{font:500 14px/1.4 var(--text);color:var(--on-primary-muted)}.mix [aria-pressed=true]{background:var(--on-primary);color:var(--text-primary)}.mix [aria-pressed=true] small{color:var(--text-primary)}`,
  };

  return S;
};
