// Train, part 1: routines, the live workout and everything around it. State keys start with "t.". Sample numbers are invented.
// A move: clip file, name, starting weight in lb, three short cues.
const MOVE = {
  goblet: ["goblet-squat", "Goblet squat", 50, "Hold one dumbbell at your chest, elbows in.", "Sit between your knees. Keep your heels down.", "Push through your feet and stand tall."],
  front: ["dumbbell-front-squat", "Front squat", 30, "Rest a dumbbell on each shoulder, elbows high.", "Brace, then sit down as low as feels good.", "Stand up with your elbows still high."],
  rdl: ["dumbbell-romanian-deadlift", "Romanian deadlift", 30, "Soft knees. Slide the weights down your thighs.", "Push your hips back until your legs stretch.", "Squeeze your glutes and stand tall."],
  split: ["dumbbell-split-squat", "Split squat", 15, "Take a long stance, weights at your sides.", "Lower your back knee toward the floor.", "Push through your front heel to stand."],
  bridge: ["dumbbell-glute-bridge", "Glute bridge", 40, "Lie down, knees bent, a weight on your hips.", "Drive through your heels and lift your hips.", "Pause at the top, then lower slowly."],
  press: ["dumbbell-floor-press", "Floor press", 40, "Lie down with your elbows a bit out.", "Press the weights up over your chest.", "Lower until your arms touch the floor."],
  ohp: ["dumbbell-overhead-press", "Overhead press", 25, "Stand tall, weights at your shoulders.", "Press straight up without leaning back.", "Lower with control to your shoulders."],
  arnold: ["dumbbell-arnold-press", "Arnold press", 20, "Start with palms facing you.", "Turn your palms as you press overhead.", "Turn them back as you lower."],
  row: ["dumbbell-bent-over-row", "Bent-over row", 35, "Hinge at the hips with a flat back.", "Pull your elbows toward your pockets.", "Lower all the way without rounding."],
  gorilla: ["dumbbell-gorilla-row", "Gorilla row", 40, "Stand wide, weights on the floor.", "Press one down and row the other.", "Swap sides and keep your back still."],
  fly: ["dumbbell-reverse-fly", "Reverse fly", 10, "Hinge forward, arms under your chest.", "Lift your arms out wide, elbows soft.", "Squeeze your back, then lower slowly."],
};
// Routines: each move with its sets and reps.
const R = {
  lower: ["Lower body", [["goblet", 4, 10], ["rdl", 3, 10], ["split", 3, 8], ["bridge", 3, 12]]],
  push: ["Push day", [["press", 3, 10], ["ohp", 3, 8], ["arnold", 3, 10]]],
  pull: ["Back and pull", [["row", 3, 10], ["gorilla", 3, 8], ["fly", 3, 12]]],
  mine: ["My routine", [["goblet", 3, 10], ["press", 3, 10], ["row", 3, 10]]],
};
const ALL = Object.keys(R);
export const state = {
  "t.rt.id": "lower", "t.ex.swap": "", "t.ex.show": "goblet",
  "t.lift.r": "lower", "t.lift.i": "1", "t.lift.set": "1", "t.lift.n": "4", "t.lift.left": "3", "t.lift.w": "50", "t.lift.reps": "10", "t.lift.did": "0", "t.lift.name": "Lower body",
  "t.lift.live": "", "t.lift.done": "", "t.lift.paused": "", "t.lift.menu": "", "t.lift.effort": "", "t.lift.log": "[]", "t.lift.total": "0",
  "t.vol.1": "0", "t.vol.2": "0", "t.vol.3": "0", "t.vol.4": "0", "t.hist": "[]", "t.r.mine.made": "",
  ...Object.fromEntries(Object.entries(R).flatMap(([k, [name, moves]]) => [[`t.r.${k}.name`, name], ...moves.flatMap(([, s, r], i) => [[`t.r.${k}.${i + 1}.s`, String(s)], [`t.r.${k}.${i + 1}.r`, String(r)], [`t.r.${k}.${i + 1}.off`, ""]])])),
  "t.gr.db": "", "t.gr.mat": "", "t.gr.water": "", "t.gr.towel": "", "t.gr.shoes": "", "t.mu.mix": "drive", "t.mu.on": "1",
};
// The attributes that open a fresh workout at the first move. Other parts use it too.
export const begin = (k) => `data-set="t.lift.r=${k};t.lift.i=1;t.lift.set=1;t.lift.did=0;t.lift.n=$t.r.${k}.1.s;t.lift.left=0;t.lift.left#=t.r.${k}.1.s - 1;t.lift.w=${MOVE[R[k][1][0][0]][2]};t.lift.reps=$t.r.${k}.1.r;t.lift.name=$t.r.${k}.name;t.vol.1=0;t.vol.2=0;t.vol.3=0;t.vol.4=0;t.lift.log=[];t.lift.live=1;t.lift.paused=;t.lift.menu=;t.lift.done=;t.lift.effort=" data-unclock="lift"`;
// Saving what was done: one total from the sets done, and one History row.
const SAVE = "t.lift.live=;t.lift.done=1;t.lift.paused=;t.lift.menu=;t.lift.total=0;t.lift.total#=t.vol.1 + t.vol.2 + t.vol.3 + t.vol.4;t.hist^=lift|$t.lift.name|$t.lift.total|$t.lift.did";
export default ({ icon, clip, img, ib }) => {
  const S = {};
  const back = (to, label = "Back") => ib(to, "ArrowLeft", label, "data-back");
  const close = `<button class="ib" aria-label="Close" data-close>${icon("X", 22)}</button>`;
  const slot = (k, i) => R[k][1][i][0];
  // Every place a move can be on screen: routine, position, move id and the condition that shows it.
  const places = ALL.flatMap((k) => R[k][1].flatMap(([m], i) => (k === "lower" && i === 0 ? [[k, 1, "goblet", "!t.ex.swap"], [k, 1, "front", "t.ex.swap"]] : [[k, i + 1, m, ""]])));
  const here = (k, i, when) => `t.lift.r=${k} & t.lift.i=${i}${when ? ` & ${when}` : ""}`;
  const movePics = (cls) => places.map(([k, i, m, when]) => `<span class="${cls}" data-if="${here(k, i, when)}">${clip(MOVE[m][0], MOVE[m][1])}</span>`).join("");
  const moveNames = places.map(([k, i, m, when]) => `<span data-if="${here(k, i, when)}">${MOVE[m][1]}</span>`).join("");

  // ---------- One routine ----------
  S.routine = {
    lead: "The routine's name stacked giant over its first move",
    html: ALL.map((k) => { const moves = R[k][1]; return `<div class="r" data-if="t.rt.id=${k}"><div class="hero">${k === "lower" ? `<span data-if="!t.ex.swap">${clip("goblet-squat", "Goblet squat")}</span><span data-if="t.ex.swap">${clip("dumbbell-front-squat", "Front squat")}</span>` : `<span>${clip(MOVE[moves[0][0]][0], MOVE[moves[0][0]][1])}</span>`}<div class="top">${back("train-routines")}<span class="two">${ib("gear", "Backpack", "What you need")}${ib("routine-edit", "Pencil", "Edit routine")}</span></div><h1><span data-text="t.r.${k}.name">${R[k][0]}</span></h1></div>
<ol>${moves.map(([m], i) => (k === "lower" && i === 0 ? ["goblet", "front"] : [m]).map((id) => `<li data-if="!t.r.${k}.${i + 1}.off${k === "lower" && i === 0 ? ` & ${id === "front" ? "" : "!"}t.ex.swap` : ""}"><a href="#exercise" data-set="t.ex.show=${id}"><b><span data-text="t.r.${k}.${i + 1}.s"></span>×<span data-text="t.r.${k}.${i + 1}.r"></span></b><span>${MOVE[id][1]}<small>${MOVE[id][2]} lb to start</small></span>${clip(MOVE[id][0], "")}</a></li>`).join("")).join("")}</ol></div>`; }).join("")
      + `<div class="foot">${ALL.map((k) => `<a class="btn" data-if="t.rt.id=${k} & !t.lift.live" href="#lift" ${begin(k)}>Start workout</a>`).join("")}<a class="btn" data-if="t.lift.live" href="#lift">Resume <span data-text="t.lift.name"></span></a></div>`,
    css: `.hero{position:relative;margin:calc(var(--top)*-1) -16px 0;height:440px;overflow:hidden}.hero>span{position:absolute;inset:0}.hero>span img{width:100%;height:100%;object-fit:cover;object-position:50% 25%}.hero:after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,rgb(10 10 11/.55),rgb(10 10 11/0) 30%,rgb(10 10 11/0) 55%,var(--background));pointer-events:none}
.hero .top{position:absolute;left:16px;right:16px;top:var(--top);z-index:2}.two{display:flex;gap:8px}h1{position:absolute;left:16px;right:16px;bottom:0;z-index:2;font:800 22cqw/.82 var(--display);font-stretch:56%;text-transform:uppercase;text-wrap:balance;overflow-wrap:anywhere}
ol{margin-top:12px!important}li a{display:grid;grid-template-columns:100px minmax(0,1fr) 56px;gap:12px;align-items:center;min-height:88px;border-top:1px solid var(--border)}li b{font:800 44px/1 var(--display);font-stretch:52%;white-space:nowrap}li a>span{font:600 16px/1.25 var(--text)}li small{display:block;font:500 14px/1.4 var(--text);color:var(--soft)}li img{width:56px;height:72px;object-fit:cover;border-radius:var(--r-sm)}`,
  };

  const stp = (k, i, key, what) => `<span class="st"><button aria-label="Fewer ${what} for ${MOVE[slot(k, i - 1)][1]}" data-step="t.r.${k}.${i}.${key}" data-by="-1" data-min="1">${icon("Minus", 20)}</button><b><span data-text="t.r.${k}.${i}.${key}"></span><small>${what}</small></b><button aria-label="More ${what} for ${MOVE[slot(k, i - 1)][1]}" data-step="t.r.${k}.${i}.${key}" data-by="1" data-max="${key === "s" ? 8 : 30}">${icon("Plus", 20)}</button></span>`;
  S["routine-edit"] = {
    lead: "The routine name as a big field over set and rep dials",
    html: `<div class="top">${back("routine")}<h1 class="lab">Edit routine</h1><span class="sp"></span></div>
${ALL.map((k) => `<div data-if="t.rt.id=${k}"><input class="name" aria-label="Routine name" data-key="t.r.${k}.name" placeholder="${R[k][0]}" maxlength="24">
${R[k][1].map(([m], j) => { const i = j + 1; return `<section><h2>${k === "lower" && j === 0 ? `<span data-if="!t.ex.swap">Goblet squat</span><span data-if="t.ex.swap">Front squat</span>` : MOVE[m][1]}${j === 0 ? (k === "lower" ? `<a class="link" href="#exercise-switch">Swap</a>` : "") : `<button class="link" data-if="!t.r.${k}.${i}.off" data-set="t.r.${k}.${i}.off=1">Remove</button><button class="link" data-if="t.r.${k}.${i}.off" data-set="t.r.${k}.${i}.off=">Put back</button>`}</h2><div data-if="!t.r.${k}.${i}.off">${stp(k, i, "s", "sets")}${stp(k, i, "r", "reps")}</div></section>`; }).join("")}</div>`).join("")}
<p class="lab">Changes save as you make them.</p>
<div class="foot"><a class="btn" data-if="t.rt.id!=mine" href="#routine" data-back data-toast="Routine saved">Finish editing</a><a class="btn" data-if="t.rt.id=mine" href="#routine" data-set="t.r.mine.made=1" data-toast="Routine saved">Save my routine</a></div>`,
    css: `.sp{width:44px}.name{width:100%;min-height:72px;border:0;border-bottom:4px solid var(--fg);background:none;color:var(--fg);outline:0;font:800 44px/1 var(--display);font-stretch:62%;text-transform:uppercase;caret-color:var(--primary);margin-bottom:8px;padding:0}.name:focus{border-color:var(--primary)}
section{padding:12px 0;border-bottom:1px solid var(--border)}h2{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:44px;font:600 16px/1.3 var(--text)}section>div{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.st{display:flex;align-items:center;justify-content:space-between;height:64px;border-radius:var(--r-md);background:var(--raised)}.st button{width:44px;height:56px;display:grid;place-items:center;text-align:center}.st b{font:800 32px/1 var(--display);font-stretch:70%;text-align:center}.st small{display:block;font:500 12px/1 var(--text);color:var(--soft)}p{margin-top:12px!important}`,
  };

  // ---------- How to do a move ----------
  const ids = Object.keys(MOVE);
  S.exercise = {
    lead: "The moving clip, full bleed, with the move's name across its feet",
    html: ids.map((m) => { const [file, name, , a, b, c] = MOVE[m]; return `<div data-if="t.ex.show=${m}"><div class="mov">${clip(file, name)}<video data-a="training-clips/${file}-v1.mp4" muted loop playsinline autoplay aria-label="${name}, one rep on a loop"></video><h1>${name}</h1></div><ol><li><b>1</b><p>${a}</p></li><li><b>2</b><p>${b}</p></li><li><b>3</b><p>${c}</p></li></ol></div>`; }).join("")
      + `<div class="over">${back("routine")}<a class="chip glass" data-if="t.ex.show=goblet" href="#exercise-switch">${icon("Repeat", 18)}Swap move</a><a class="chip glass" data-if="t.ex.show=front" href="#exercise-switch">${icon("Repeat", 18)}Swap move</a></div><div class="foot"><a class="btn alt" data-if="t.lift.live" href="#lift">Go back to workout</a><a class="btn" data-if="!t.lift.live" href="#routine" data-back>Back to the routine</a></div>`,
    css: `.mov{position:relative;margin:calc(var(--top)*-1) -16px 0;height:540px;max-height:62vh;overflow:hidden}.mov>img,.mov>video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.mov:after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,rgb(10 10 11/.5),rgb(10 10 11/0) 20%,rgb(10 10 11/0) 62%,var(--background));pointer-events:none}
h1{position:absolute;left:16px;right:16px;bottom:0;z-index:2;font:800 17cqw/.85 var(--display);font-stretch:56%;text-transform:uppercase;text-wrap:balance}.scr>.over,.over{position:absolute!important;left:16px;right:16px;top:var(--top);z-index:4!important;display:flex;justify-content:space-between;align-items:center}
ol{margin-top:12px!important}li{display:grid;grid-template-columns:44px 1fr;gap:8px;align-items:center;min-height:72px;border-bottom:1px solid var(--border)}li b{font:800 56px/1 var(--display);font-stretch:50%}li p{font:500 16px/1.4 var(--text)}`,
  };

  S["exercise-switch"] = {
    over: "exercise",
    lead: "Two squats standing side by side",
    html: `<div class="top"><h1 class="t2">Swap the squat</h1>${close}</div>
<div class="vs"><button data-set="t.ex.swap=;t.ex.show=goblet" data-on="t.ex.swap=">${clip("goblet-squat", "Goblet squat, one dumbbell at the chest")}<b>Goblet squat</b><small>One dumbbell</small></button><button data-set="t.ex.swap=1;t.ex.show=front" data-on="t.ex.swap=1">${clip("dumbbell-front-squat", "Front squat, a dumbbell on each shoulder")}<b>Front squat</b><small>Two dumbbells</small></button></div>
<p class="lab">This changes Lower body from now on. Sets you already did stay the same.</p>
<button class="btn" data-close>Keep this one</button>`,
    css: `.vs{display:grid;grid-template-columns:1fr 1fr;gap:8px}.vs button{text-align:left;min-width:0}.vs img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:var(--r-md);filter:grayscale(1) brightness(.6)}.vs [aria-pressed=true] img{filter:none;outline:4px solid var(--fg);outline-offset:-4px}.vs b{display:block;margin-top:8px;font:800 28px/1 var(--display);font-stretch:66%;text-transform:uppercase}.vs small{font:500 14px/1.4 var(--text);color:var(--soft)}p{margin:16px 0!important}`,
  };

  // ---------- The set ----------
  // Done for this set: the sum, the log, then either the next set, the next move or the end.
  const logged = (i, name) => `t.vol.${i}#=t.lift.w * t.lift.reps;t.lift.did#=1;t.lift.log^=${name}|$t.lift.w|$t.lift.reps;t.lift.live=1`;
  const off = (k, a, b) => Array.from({ length: b - a }, (_, n) => `t.r.${k}.${a + n}.off`);
  const dones = places.map(([k, i, m, when]) => {
    const name = MOVE[m][1], base = `${here(k, i, when)} & !t.lift.done & !t.lift.paused`, len = R[k][1].length;
    let out = `<a class="btn" data-if="${base} & t.lift.left gt 0" href="#lift-rest" data-set="${logged(i, name)};t.lift.set#=1;t.lift.left#=-1" data-unclock="rest">Log set <span data-text="t.lift.set"></span></a>`;
    for (let j = i + 1; j <= len; j++) out += `<a class="btn" data-if="${[base, "t.lift.left=0", `!t.r.${k}.${j}.off`, ...off(k, i + 1, j)].join(" & ")}" href="#lift-rest" data-set="${logged(i, name)};t.lift.i=${j};t.lift.set=1;t.lift.n=$t.r.${k}.${j}.s;t.lift.left=0;t.lift.left#=t.r.${k}.${j}.s - 1;t.lift.w=${MOVE[slot(k, j - 1)][2]};t.lift.reps=$t.r.${k}.${j}.r" data-unclock="rest">Log set <span data-text="t.lift.set"></span></a>`;
    out += `<a class="btn" data-if="${[base, "t.lift.left=0", ...off(k, i + 1, len + 1)].join(" & ")}" href="#lift-effort" data-set="${logged(i, name)};t.lift.set#=1;${SAVE}">Log your last set</a>`;
    return out;
  }).join("");
  const tiles = Array.from({ length: 8 }, (_, n) => n + 1).map((n) => `<span class="done" data-if="t.lift.set gt ${n} & t.lift.n gt ${n - 1}">${icon("Check", 18)}</span><span class="now" data-if="t.lift.set=${n} & t.lift.n gt ${n - 1}">${n}</span><span data-if="t.lift.set lt ${n} & t.lift.n gt ${n - 1}">${n}</span>`).join("");
  const dial = (key, by, unit, less, more) => `<div class="step"><button aria-label="${less}" data-step="${key}" data-by="-${by}" data-min="0">${icon("Minus", 20)}</button><b><span data-text="${key}"></span><small>${unit}</small></b><button aria-label="${more}" data-step="${key}" data-by="${by}" data-max="999">${icon("Plus", 20)}</button></div>`;
  S.lift = {
    lead: "Sets done as a ghost figure filling over the lifter",
    html: `<div class="stage down">${movePics("pic")}</div>
<div class="top">${ib(null, "X", "Pause or leave", 'data-set="t.lift.menu=1"')}<b class="clk" data-clock="0" data-dir="up" data-keep="lift" data-while="t.lift.live & !t.lift.paused">0:00</b><span class="two">${ib("music", "Music", "Workout music")}${places.map(([k, i, m, when]) => `<a class="ib" data-if="${here(k, i, when)}" href="#exercise" data-set="t.ex.show=${m}" aria-label="Watch the move">${icon("Play", 22)}</a>`).join("")}</span></div>
<div class="ghost" aria-hidden="true"><span class="fill" data-bar="t.lift.set / t.lift.n * 100 - 100 / t.lift.n" data-calc="t.lift.set - 1">0</span></div>
<div class="who"><p><span data-calc="t.lift.set - 1">0</span> of <span data-text="t.lift.n">4</span> sets done</p><h1>${moveNames}</h1></div>
<div class="foot"><div data-if="!t.lift.menu & !t.lift.paused & !t.lift.done">
<div class="sets">${tiles}</div><div class="steppers">${dial("t.lift.w", 5, "lb", "Less weight", "More weight")}${dial("t.lift.reps", 1, "reps", "Fewer reps", "More reps")}</div></div>
<div data-if="!t.lift.menu">${dones}<a class="btn" data-if="t.lift.done" href="#lift-finish">See your totals</a><button class="btn" data-if="t.lift.paused" data-set="t.lift.paused=">Resume workout</button><a class="btn quiet" data-if="t.lift.paused" href="#train">Go to Train for now</a></div>
<div class="menu" data-if="t.lift.menu=1"><h2>Take a break?</h2><button class="btn" data-set="t.lift.menu=">Keep lifting</button><button class="btn alt" data-set="t.lift.paused=1;t.lift.menu=">${icon("Pause", 20)}Pause</button><a class="btn alt" data-if="t.lift.did gt 0 & !t.lift.done" href="#lift-finish" data-set="${SAVE}">${icon("Flag", 20)}Finish early</a><button class="btn bad" data-set="t.lift.menu=2">${icon("Trash2", 20)}Discard</button></div>
<div class="menu" data-if="t.lift.menu=2"><h2>Discard this workout?</h2><p>Your <span data-text="t.lift.did">0</span> logged sets will be gone.</p><a class="btn bad" href="#train" data-set="t.lift.live=;t.lift.menu=;t.lift.paused=;t.lift.done=;t.lift.did=0;t.lift.log=[];t.lift.set=1" data-unclock="lift" data-toast="Workout discarded">Yes, discard it</a><button class="btn alt" data-set="t.lift.menu=">Keep it</button></div></div>`,
    css: `.stage{height:700px;max-height:100%}.stage .pic{position:absolute;inset:0}.stage img{width:100%;height:100%;object-fit:cover;object-position:50% 30%}.stage.down:after{background:linear-gradient(to bottom,rgb(10 10 11/.55) 0,rgb(10 10 11/0) 130px,rgb(10 10 11/0) 52%,rgb(10 10 11/.88) 72%,var(--background) 92%)}
.two{display:flex;gap:8px}.clk{font:600 20px/1 var(--text);font-variant-numeric:tabular-nums;margin-left:52px}
.ghost{position:absolute!important;left:0;right:0;top:19%;text-align:center;pointer-events:none;z-index:1}.ghost .fill{display:inline-block;font:800 min(100cqw,44vh)/.76 var(--display);font-stretch:62%;background:linear-gradient(to top,rgb(255 77 20/.84) var(--v),rgb(255 255 255/.24) var(--v));-webkit-background-clip:text;background-clip:text}
.who{margin-top:auto!important}.who p{font:500 14px/1.3 var(--text)}h1{margin-top:8px!important;font:800 40px/.95 var(--display);font-stretch:66%;text-transform:uppercase}
.foot{margin-top:0!important;background:none;padding-top:12px}.sets{display:flex;gap:8px}.sets span{flex:1;min-width:0;height:44px;border-radius:var(--r-sm);background:var(--raised);display:grid;place-items:center;font:700 20px/1 var(--display);color:var(--soft)}.sets .done{background:var(--fg);color:var(--bg)}.sets .now{background:var(--primary);color:var(--on-primary)}
.steppers{display:flex;gap:8px;margin:8px 0}.step{flex:1;display:flex;align-items:center;justify-content:space-between;height:64px;border-radius:var(--r-md);background:var(--raised);padding:0 4px}.step button{width:44px;height:56px;display:grid;place-items:center;text-align:center}.step b{font:800 32px/1 var(--display);font-stretch:70%;white-space:nowrap}.step small{font:500 12px/1 var(--text);color:var(--soft);margin-left:3px}
.menu{background:var(--surface);border-radius:28px 28px 0 0;margin:0 -16px;padding:20px 16px 4px}.menu>*+*{margin-top:8px!important}.menu h2{font:800 32px/1 var(--display);font-stretch:66%;text-transform:uppercase}`,
  };

  S["lift-rest"] = {
    lead: "Rest seconds as tall as the screen is wide",
    html: `<div class="top">${ib("lift", "X", "Pause or leave", 'data-set="t.lift.menu=1" data-unclock="rest"')}<h1 class="lab">Rest</h1>${ib("music", "Music", "Workout music")}</div>
<p class="cd" data-clock="90" data-keep="rest" data-then="lift">1:30</p><div class="drain" aria-hidden="true"><i></i></div>
<div class="next"><span class="ph">${movePics("pic")}</span><p><small>Next, set <span data-text="t.lift.set"></span> of <span data-text="t.lift.n"></span></small><b>${moveNames}</b><em><span data-text="t.lift.w"></span> lb × <span data-text="t.lift.reps"></span></em></p></div>
<div class="foot"><a class="btn" href="#lift" data-back data-unclock="rest">${icon("SkipForward", 20)}Skip rest</a></div>`,
    css: `.cd{font:800 56cqw/.8 var(--display);font-stretch:50%;text-align:center;font-variant-numeric:tabular-nums;margin-top:8px!important}.drain{height:24px;background:var(--raised);margin:16px -16px 0}.drain i{display:block;height:100%;width:var(--t,100%);background:var(--primary);transition:width 1s linear}
.next{display:grid;grid-template-columns:44% 1fr;gap:16px;align-items:end;margin-top:auto!important;padding-top:24px}.ph img{width:100%;aspect-ratio:3/4;max-height:30vh;object-fit:cover;border-radius:var(--r-md)}small{display:block;font:500 14px/1.3 var(--text);color:var(--soft)}b{display:block;margin:8px 0;font:800 32px/.95 var(--display);font-stretch:66%;text-transform:uppercase}em{font:600 20px/1.2 var(--text);font-style:normal}`,
  };

  const words = ["Very easy", "Very easy", "Easy", "Easy", "Steady", "Steady", "Hard", "Hard", "Very hard", "All you had"];
  S["lift-effort"] = {
    over: "lift",
    lead: "Ten bars that grow from easy to all you had",
    html: `<div class="top"><h1 class="t2">How hard was that?</h1>${close}</div>
<div class="bars">${words.map((w, i) => `<a href="#lift-finish" data-set="t.lift.effort=${i + 1}" class="w${i + 1}" aria-label="${i + 1}, ${w.toLowerCase()}"><b>${i + 1}</b><span>${i % 2 ? "" : w}</span></a>`).join("")}</div>
<a class="btn quiet" href="#lift-finish">Skip this</a>`,
    css: `.top{margin-bottom:8px!important}.bars{display:grid;gap:2px}.bars a{display:flex;align-items:center;gap:12px;min-height:44px;background:linear-gradient(to right,var(--raised) var(--w),var(--bg) var(--w));border-radius:var(--r-sm);padding:0 12px}.bars b{font:800 28px/1 var(--display);font-stretch:60%;width:28px}.bars span{font:500 14px/1 var(--text);white-space:nowrap}
${words.map((_, i) => `.w${i + 1}{--w:${46 + i * 6}%}`).join("")}`,
  };

  S["lift-finish"] = {
    tone: "lit",
    lead: "Pounds lifted, black and huge on white",
    html: `<div class="top"><span class="lab"><span data-text="t.lift.name">Lower body</span>, saved</span>${ib("train", "X", "Close")}</div>
<h1>Workout done</h1><p class="total" data-text="t.lift.total" data-n></p><p class="of">lb lifted in <span data-text="t.lift.did">0</span> sets</p>
<p class="eff" data-if="t.lift.effort">You rated it <b data-text="t.lift.effort"></b> out of 10.</p>
<ul data-each="t.lift.log"><template><li><span>{0}</span><b>{1} lb × {2}</b></li></template></ul>
<p class="eff" data-if="!t.lift.log.n">No sets logged yet.</p>
<div class="foot"><a class="btn" href="#train">Go back to Train</a><a class="btn quiet" href="#train-history">See history</a></div>`,
    css: `h1{font:800 14cqw/.9 var(--display);font-stretch:58%;text-transform:uppercase}.total{font:800 48cqw/.8 var(--display);font-stretch:50%;margin-top:16px!important;font-variant-numeric:tabular-nums;white-space:nowrap}.of{font:600 20px/1.3 var(--text);margin-top:8px!important}.eff{margin-top:8px!important}
ul{margin-top:20px!important}li{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:40px;border-top:1px solid var(--fg)}li b{font:800 24px/1 var(--display);font-stretch:66%;white-space:nowrap}`,
  };

  // ---------- Gear and music ----------
  const gear = [["db", "Dumbbells", "Two, 10 to 50 lb"], ["mat", "Mat", "For bridges and presses"], ["water", "Water", "A full bottle"], ["towel", "Towel", "Small is fine"], ["shoes", "Flat shoes", "Or bare feet"]];
  S.gear = {
    lead: "Packing words you strike off one by one",
    html: `<div class="top">${back("routine")}<button class="chip" data-set="t.gr.db=;t.gr.mat=;t.gr.water=;t.gr.towel=;t.gr.shoes=">Clear ticks</button></div>
<h1 class="lab">What you need</h1>
<ul>${gear.map(([k, n, s]) => `<li><button data-toggle="t.gr.${k}" data-on="t.gr.${k}=1"><b>${n}</b><small>${s}</small></button></li>`).join("")}</ul>
<div class="foot"><p class="all" data-if="t.gr.db & t.gr.mat & t.gr.water & t.gr.towel & t.gr.shoes">All packed</p><a class="btn" href="#routine" data-back>I'm ready</a></div>`,
    css: `ul{margin-top:8px!important}button{display:block;width:100%;padding:12px 0;border-bottom:1px solid var(--border);text-align:left}b{display:block;font:800 18cqw/.85 var(--display);font-stretch:52%;text-transform:uppercase}small{display:block;margin-top:4px;font:500 14px/1.3 var(--text);color:var(--soft)}[aria-pressed=true] b{color:var(--fat);text-decoration:line-through;text-decoration-color:var(--primary);text-decoration-thickness:6px}.all{text-align:center;font:600 16px/1.4 var(--text)}`,
  };

  const mixes = [["warm", "Warm up", 124, "Soft Start"], ["heavy", "Heavy", 120, "Low Ceiling"], ["iron", "Iron", 119, "Cold Rack"], ["drive", "Drive", 120, "Long Stairs"], ["sprint", "Sprint", 170, "Quick Copper"], ["calm", "Cool down", 80, "Slow Porch"]];
  S.music = {
    over: "lift",
    lead: "The playing track's name in three-storey type",
    html: `<div class="top"><h1 class="lab">Workout music</h1>${close}</div>
${mixes.map(([k, n, bpm, track]) => `<div data-if="t.mu.mix=${k}"><h2>${track}</h2><p class="bpm">${n}, ${bpm} beats a minute</p></div>`).join("")}
<button class="btn" data-toggle="t.mu.on"><span data-if="t.mu.on">Pause music</span><span data-if="!t.mu.on">Play music</span></button>
<div class="mix">${mixes.map(([k, n, bpm]) => `<button data-set="t.mu.mix=${k};t.mu.on=1" data-on="t.mu.mix=${k}"><b>${bpm}</b><small>${n}</small></button>`).join("")}</div>
<p class="lab">Your workout clock keeps running.</p>`,
    css: `h2{font:800 27cqw/.8 var(--display);font-stretch:50%;text-transform:uppercase}.bpm{margin:8px 0 16px!important;color:var(--soft)}.mix{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:16px 0 12px}.mix button{min-height:80px;border-radius:var(--r-md);background:var(--raised);text-align:center}.mix b{display:block;font:800 32px/1 var(--display);font-stretch:60%}.mix small{font:500 14px/1.4 var(--text)}.mix [aria-pressed=true]{background:var(--fg);color:var(--bg)}`,
  };

  return S;
};
