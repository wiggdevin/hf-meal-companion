import { meals, ingredients, shop, club, target, eaten, left, got } from "./data.mjs";
const n = (v) => v.toLocaleString("en-US");
const lunch = meals[2];
export default ({ icon, img }) => {
  const dock = (on) => `<nav class="dock" aria-label="Main">${[["Today", "Utensils"], ["Shop", "ShoppingBag"], ["Train", "Dumbbell"], ["Community", "Users"]]
    .map(([t, i]) => `<a href="#" ${t === on ? 'aria-current="page"' : ""}>${icon(i, 22)}<span>${t}</span></a>`).join("")}</nav>`;
  const macroBar = (m) => { const k = [m.p * 4, m.c * 4, m.f * 9]; return `<div class="mbar" role="img" aria-label="Protein ${m.p} g, carbs ${m.c} g, fat ${m.f} g"><i class="p" style="flex:${k[0]}"></i><i class="c" style="flex:${k[1]}"></i><i class="f" style="flex:${k[2]}"></i></div>`; };
  const macros = (m) => `<dl class="macros"><div class="p"><dt>Protein</dt><dd>${m.p}<small>g</small></dd></div><div class="c"><dt>Carbs</dt><dd>${m.c}<small>g</small></dd></div><div class="f"><dt>Fat</dt><dd>${m.f}<small>g</small></dd></div></dl>`;
  const rail = `<div class="rail" role="img" aria-label="Two of five meals eaten. Lunch is next.">${meals.map((m) => `<i class="${m.done ? "done" : m.next ? "now" : ""}" style="flex:${m.kcal}"></i>`).join("")}</div>`;
  const top = (l, r = "") => `<header class="top"><b class="mark">${l}</b>${r}</header>`;
  const icb = (i, label) => `<button class="icb" aria-label="${label}">${icon(i, 20)}</button>`;

  const today = `<section class="screen" data-name="today">
    <img class="stage" src="${img("meal-art/rice-bowl.webp")}" alt="Chicken, rice, broccoli and peppers in a bowl" style="object-position:50% 50%">
    <div class="scrim both"></div>
    ${top("JADOS", `<button class="chip glass">${icon("MessageCircle", 16)}Ask Dash</button>`)}
    <div class="hero"><h1 class="fill" style="--f:${Math.round((eaten.kcal / target.kcal) * 100)}%">${n(eaten.kcal)}</h1><p>of ${n(target.kcal)} kcal, <span data-left>${n(left.kcal)}</span> left</p></div>
    <div class="foot">
      <div class="row"><span class="tag">Lunch</span><span class="t">${lunch.time}</span><span class="end">Meal 3 of 5</span></div>
      <h2 class="title-lg">${lunch.title}</h2>
      <div class="kline"><b>${lunch.kcal}<small>kcal</small></b>${macros(lunch)}</div>
      <button class="btn" data-eat>Eat lunch</button>
      ${rail}
    </div>${dock("Today")}</section>`;

  const meal = `<section class="screen" data-name="meal">
    <div class="photo" style="height:348px"><img src="${img("meal-art/rice-bowl.webp")}" alt="Chicken, rice, broccoli and peppers in a bowl" style="object-position:50% 62%"><div class="scrim down"></div></div>
    <header class="top">${icb("ArrowLeft", "Back")}${icb("Repeat2", "Swap this meal")}</header>
    <div class="over" style="top:290px"><h1 class="title-lg">${lunch.title}</h1></div>
    <div class="body" style="top:348px">
      <ul class="ing">${ingredients.map((i) => `<li><b>${i.amount}<small>${i.unit}</small></b><span>${i.name}</span><em>${i.kcal} kcal</em></li>`).join("")}</ul>
      ${macroBar(lunch)}${macros(lunch)}
    </div>
    <div class="sticky"><button class="btn" data-eat>Eat lunch<span>${lunch.kcal} kcal</span></button></div></section>`;

  const set = `<section class="screen" data-name="set">
    <img class="stage tall" src="${img("training-clips/goblet-squat-v1.jpg")}" alt="Goblet squat, standing with one dumbbell at the chest" style="object-position:50% 40%">
    <div class="scrim set"></div>
    ${`<header class="top">${icb("X", "End workout")}<span class="clock">24:10</span>${icb("Play", "Watch the movement")}</header>`}
    <div class="ghost" aria-hidden="true"><span class="fill" data-sets style="--f:50%">2</span></div>
    <div class="foot nodock">
      <div class="row"><span class="t" data-setline>2 of 4 sets done</span></div>
      <h1 class="title-lg">Goblet squat</h1>
      <div class="sets" role="list" aria-label="Sets">${[1, 2, 3, 4].map((s) => `<span role="listitem" class="${s < 3 ? "done" : s === 3 ? "now" : ""}">${s < 3 ? icon("Check", 18) : s}</span>`).join("")}</div>
      <div class="steppers">
        <div class="step"><button aria-label="Less weight">${icon("Minus", 20)}</button><b>50<small>lb</small></b><button aria-label="More weight">${icon("Plus", 20)}</button></div>
        <div class="step"><button aria-label="Fewer reps">${icon("Minus", 20)}</button><b>10<small>reps</small></b><button aria-label="More reps">${icon("Plus", 20)}</button></div>
      </div>
      <button class="btn" data-log>Log set 3</button>
      <p class="hint">Last time 45 lb, 10 reps</p>
    </div></section>`;

  const run = `<section class="screen" data-name="run">
    <header class="top">${icb("ChevronDown", "Keep running and go back")}<b class="mark">Easy run</b><span class="gps">GPS on</span></header>
    <div class="runnum"><span class="fill" style="--f:60%">2.41</span><p>of 4 miles, 1.59 to go</p></div>
    <dl class="runrow"><div><dt>Pace</dt><dd>8:42<small>per mile</small></dd></div><div><dt>Time</dt><dd>20:58</dd></div><div><dt>Heart rate</dt><dd>148<small>bpm</small></dd></div></dl>
    <div class="sticky clear"><button class="btn tallb">${icon("Pause", 24)}Pause</button></div></section>`;

  const rest = shop.filter((s) => !s.got);
  const shopS = `<section class="screen" data-name="shop">
    ${top("Shop", `<button class="chip">${icon("Plus", 16)}Add</button>`)}
    <div class="stacknum"><span class="fill" style="--f:${Math.round((got / shop.length) * 100)}%">${got}</span><img src="${img("food-art/salmon-wild-sockeye-cooked.webp")}" alt="Salmon fillet"><p>of ${shop.length} in the cart</p></div>
    <div class="body" style="top:352px">
      <div class="row"><span class="tag">Next</span><span class="t">Fish counter</span></div>
      <h1 class="title-lg">Salmon fillet</h1>
      <p class="sub">1½ lb<span>$17.97</span></p>
      <button class="btn">Got it</button>
      <ul class="list">${rest.slice(1, 4).map((s) => `<li><span>${s.name}<small>${s.qty}</small></span><em>$${s.price.toFixed(2)}</em></li>`).join("")}</ul>
    </div>${dock("Shop")}</section>`;

  const community = `<section class="screen" data-name="community">
    <img class="stage" src="${img("training-clips/mountain-climber-v1.jpg")}" alt="Mountain climber exercise" style="top:88px;height:520px">
    <div class="scrim club"></div>
    ${top("Harbor Run Club", icb("UserPlus", "Invite a friend"))}
    <div class="hero side"><h1 class="fill" style="--f:69%">27.4</h1><p>of 40 miles<br>in December</p></div>
    <div class="body" style="top:426px"><ol class="board">${club.map(([w, m], i) => `<li class="${w === "You" ? "me" : ""}"><b>${i + 1}</b><span>${w}</span><i><u style="width:${(m / 40) * 100}%"></u></i><em>${m.toFixed(1)}<small>mi</small></em></li>`).join("")}</ol>
    <button class="btn">Start a run</button></div>${dock("Community")}</section>`;

  const comps = [
    ["Fill numeral", "The number is the gauge. Orange rises from the bottom as the job gets done, and the total always sits beside it.", `<div class="cs-n"><span class="fill" style="--f:0%">0</span><span class="fill" style="--f:32%">32</span><span class="fill" style="--f:69%">69</span><span class="fill" style="--f:100%">100</span></div>`],
    ["Buttons", "One primary on a screen. The result shows inside the button.", `<div class="cs"><button class="btn">Eat lunch</button><button class="btn busy" aria-busy="true">${icon("LoaderCircle", 18)}Saving</button><button class="btn ok">${icon("Check", 20)}Lunch eaten</button><button class="btn bad">${icon("RotateCcw", 18)}Not saved. Try again</button><button class="btn dark2">Swap meal</button><button class="btn quiet">Skip lunch</button></div>`],
    ["Macro bar", "Protein white, carbs peach, fat grey. Each part is its share of the calories.", `<div class="cs">${macroBar(lunch)}${macros(lunch)}</div>`],
    ["Day rail", "Five meals, each as wide as its calories. Orange is next.", `<div class="cs">${rail}</div>`],
    ["Meal row", "Time, name, calories. The same place every time.", `<ul class="mrows">${meals.map((m) => `<li class="${m.done ? "done" : m.next ? "now" : ""}"><time>${m.time.replace(" ", "<br>")}</time><span>${m.title}<small>P ${m.p} · C ${m.c} · F ${m.f}</small></span><em>${m.done ? icon("Check", 18) : ""}${m.kcal}</em></li>`).join("")}</ul>`],
    ["Steppers and sets", "Big enough to hit with tired hands.", `<div class="cs"><div class="steppers"><div class="step"><button aria-label="Less">${icon("Minus", 20)}</button><b>50<small>lb</small></b><button aria-label="More">${icon("Plus", 20)}</button></div></div><div class="sets"><span class="done">${icon("Check", 18)}</span><span class="done">${icon("Check", 18)}</span><span class="now">3</span><span>4</span></div></div>`],
    ["Chips and field", "A focused field gets a brighter fill. No ring, no box.", `<div class="cs"><div class="wrap"><button class="chip on">High protein</button><button class="chip">Under 20 min</button><button class="chip">No cook</button></div><label class="field"><span>Weight</span><input value="172.4" inputmode="decimal" aria-label="Weight in pounds"><em>lb</em></label></div>`],
    ["Empty and error", "Say what goes here and the next step.", `<div class="cs"><div class="note"><b>No meals yet</b><p>Pick the foods you like and the day fills in.</p><button class="btn">Pick foods</button></div><div class="note err"><b>Could not load Thursday</b><p>Your logged meals are safe on this phone.</p><button class="btn dark2">Try again</button></div></div>`],
  ];
  return { screens: [["Today", today], ["Meal", meal], ["Log a set", set], ["Live run", run], ["Shop", shopS], ["Community", community]], comps };
};

export const css = `
body{background:#000;color:var(--text-primary)}
.sheet>header h1,.sheet>h2{font-family:var(--display);font-stretch:75%;font-weight:800;text-transform:uppercase;line-height:.92}
.screen{background:var(--background);color:var(--text-primary)}
.fill{--f:0%;background:linear-gradient(to top,var(--primary) var(--f),var(--text-primary) var(--f));-webkit-background-clip:text;background-clip:text;color:transparent;transition:--f .9s cubic-bezier(.2,.9,.25,1)}
.stage{position:absolute;inset:0;width:100%;height:640px;object-fit:cover}.stage.tall{height:700px}
.scrim{position:absolute;inset:0;pointer-events:none}
.scrim.both{background:linear-gradient(to bottom,rgb(10 10 11/.9) 0,rgb(10 10 11/.66) 250px,rgb(10 10 11/0) 350px,rgb(10 10 11/0) 400px,rgb(10 10 11/.9) 530px,var(--background) 620px)}
.scrim.set{background:linear-gradient(to bottom,rgb(10 10 11/.5) 0,rgb(10 10 11/0) 130px,rgb(10 10 11/0) 420px,rgb(10 10 11/.88) 560px,var(--background) 660px)}.scrim.club{background:linear-gradient(to bottom,var(--background) 88px,rgb(10 10 11/.6) 210px,rgb(10 10 11/0) 270px,rgb(10 10 11/0) 340px,var(--background) 436px)}.hero.side{display:flex;align-items:flex-end;gap:12px}.hero.side p{margin:0 0 2px}.hero.side .fill{font-size:160px}
.scrim.down{background:linear-gradient(to bottom,rgb(10 10 11/.35),rgb(10 10 11/0) 35%,rgb(10 10 11/.35) 60%,var(--background))}
.top{position:absolute;left:16px;right:16px;top:44px;height:44px;display:flex;align-items:center;justify-content:space-between;z-index:3}
.mark{font-family:var(--display);font-stretch:100%;font-weight:800;font-size:20px;letter-spacing:.02em;text-transform:uppercase}
.clock{font:600 16px/1 var(--text);font-variant-numeric:tabular-nums}
.icb{width:44px;height:44px;border-radius:999px;background:rgb(30 30 33/.72);backdrop-filter:blur(18px);display:grid;place-items:center;color:inherit}
.chip{display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 16px;border-radius:999px;background:var(--raised);color:var(--text-primary);font:500 14px/1 var(--text)}
.chip.glass{background:rgb(10 10 11/.55);backdrop-filter:blur(18px)}.chip.on{background:var(--text-primary);color:var(--on-primary)}
.hero{position:absolute;left:14px;right:16px;top:104px;z-index:2}
.hero .fill{font-family:var(--display);font-size:208px;font-stretch:50%;font-weight:800;line-height:.76;letter-spacing:.018em;margin:0;display:inline-block;padding:4px 4px 0 0}
.hero p{margin:14px 2px 0;font:500 16px/1.3 var(--text)}
.foot{position:absolute;left:16px;right:16px;bottom:96px;z-index:3;display:grid;gap:14px}.foot.nodock{bottom:34px}
.row{display:flex;align-items:center;gap:10px;font:500 14px/1 var(--text)}.row .t{color:var(--text-primary)}.row .end{margin-left:auto}
.tag{background:var(--primary);color:var(--on-primary);font:700 14px/1 var(--text);padding:6px 10px;border-radius:var(--r-sm)}
.title-lg{font-family:var(--display);font-stretch:70%;font-weight:800;font-size:40px;line-height:.95;text-transform:uppercase;margin:0;text-wrap:balance}
.kline{display:flex;align-items:flex-end;justify-content:space-between;gap:20px}
.kline>b{font:700 28px/1 var(--display);font-stretch:75%;white-space:nowrap}.kline small,.macros small,.step small,.ing small{font:500 12px/1 var(--text);color:var(--text-muted);margin-left:3px}
.macros{display:flex;gap:18px;margin:0}.macros dt{font:500 12px/1 var(--text);color:var(--text-muted);display:flex;align-items:center;gap:6px;margin-bottom:6px}
.macros dt:before{content:"";width:8px;height:8px;border-radius:2px;background:var(--k)}.macros .p{--k:var(--protein)}.macros .c{--k:var(--carbs)}.macros .f{--k:var(--fat)}
.macros dd{margin:0;font:700 20px/1 var(--display);font-stretch:80%}
.btn{height:56px;width:100%;border-radius:999px;background:var(--primary);color:var(--on-primary);font:700 16px/1 var(--text);display:flex;align-items:center;justify-content:center;gap:10px;transition:transform .16s,background .2s}
.btn:active{transform:scale(.97)}.btn span{margin-left:auto;font-weight:600}.btn:has(span){padding:0 24px;justify-content:flex-start}
.btn.dark2{background:var(--raised);color:var(--text-primary)}.btn.quiet{background:none;color:var(--text-primary);height:44px}
.btn.ok{background:var(--text-primary);color:var(--on-primary)}.btn.bad{background:var(--raised);color:var(--danger)}.btn.busy{background:var(--raised);color:var(--text-primary)}.tallb{height:88px;font-size:20px}
.rail{display:flex;gap:4px;height:8px}.rail i{background:var(--border);border-radius:2px}.rail .done{background:var(--text-primary)}.rail .now{background:var(--primary)}
.dock{position:absolute;left:0;right:0;bottom:0;height:80px;display:flex;padding:0 8px 14px;z-index:4;background:var(--background)}
.dock a{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;font:500 12px/1 var(--text);color:var(--text-muted);text-decoration:none}.dock a[aria-current]{color:var(--text-primary)}.dock a[aria-current] svg{color:var(--primary)}
.photo{position:absolute;left:0;right:0;top:0;overflow:hidden}.photo img{width:100%;height:100%;object-fit:cover}
.over{position:absolute;left:16px;right:60px;z-index:3}
.body{position:absolute;left:16px;right:16px;z-index:3;display:grid;gap:16px}
.ing{list-style:none;margin:0;padding:0}.ing li{display:grid;grid-template-columns:92px 1fr auto;align-items:center;height:66px;border-bottom:1px solid var(--border)}
.ing b{font:800 40px/1 var(--display);font-stretch:60%}.ing span{font:500 16px/1.2 var(--text)}.ing em{font:500 14px/1 var(--text);color:var(--text-muted)}
.mbar{display:flex;gap:3px;height:12px;margin-top:4px}.mbar i{border-radius:3px}.mbar .p{background:var(--protein)}.mbar .c{background:var(--carbs)}.mbar .f{background:var(--fat)}
.body>.macros{justify-content:space-between}.body>.macros dd{font-size:28px}
.sticky{position:absolute;left:16px;right:16px;bottom:36px;z-index:4}
.ghost{position:absolute;left:0;right:0;top:196px;text-align:center;z-index:1}
.ghost .fill{font-family:var(--display);font-size:410px;font-stretch:62%;font-weight:800;line-height:.76;display:inline-block;letter-spacing:-.03em;background:linear-gradient(to top,rgb(255 77 20/.84) var(--f),rgb(255 255 255/.24) var(--f));-webkit-background-clip:text;background-clip:text}
.sets{display:flex;gap:8px}.sets span{flex:1;height:44px;border-radius:var(--r-sm);background:var(--raised);display:grid;place-items:center;font:700 20px/1 var(--display);color:var(--text-muted)}
.sets .done{background:var(--text-primary);color:var(--on-primary)}.sets .now{background:var(--primary);color:var(--on-primary)}
.steppers{display:flex;gap:8px}.step{flex:1;display:flex;align-items:center;justify-content:space-between;height:64px;border-radius:var(--r-md);background:var(--raised);padding:0 4px}
.step button{width:44px;height:56px;display:grid;place-items:center;color:var(--text-primary)}.step b{font:800 32px/1 var(--display);font-stretch:70%;white-space:nowrap}
.hint{margin:0;text-align:center;font:500 14px/1.3 var(--text);color:var(--text-muted)}
.runnum{position:absolute;left:12px;right:12px;top:120px}.runnum span{font-family:var(--display);font-stretch:50%;font-weight:800;font-size:258px;line-height:.76;letter-spacing:.012em;display:block}.runnum p{margin:16px 4px 0;font:600 16px/1.2 var(--text)}
.runrow{position:absolute;left:16px;right:16px;top:398px;margin:0}.runrow div{display:flex;align-items:center;justify-content:space-between;height:92px;border-top:1px solid var(--border)}.runrow dt{font:500 16px/1.2 var(--text)}.runrow dd{margin:0;font:800 64px/.8 var(--display);font-stretch:50%;letter-spacing:.02em}.runrow small{font:500 14px/1 var(--text);letter-spacing:0;color:var(--text-muted);margin-left:6px}
.gps{font:500 14px/1 var(--text);color:var(--text-muted)}
.stacknum{position:absolute;left:0;right:0;top:92px;height:224px}.stacknum .fill{position:absolute;left:16px;top:8px;font-family:var(--display);font-stretch:50%;font-weight:800;font-size:276px;line-height:.76;letter-spacing:.012em}.stacknum img{position:absolute;right:8px;top:18px;width:196px}
.stacknum p{position:absolute;left:18px;top:226px;margin:0;font:500 16px/1.3 var(--text)}
.sub{margin:-6px 0 0;display:flex;justify-content:space-between;font:500 16px/1.3 var(--text)}
.list{list-style:none;margin:4px 0 0;padding:0}.list li{display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;height:64px;border-top:1px solid var(--border)}
.list span{font:500 16px/1.2 var(--text)}.list small,.mrows small{display:block;font:400 14px/1.3 var(--text);color:var(--text-muted)}.list em,.board em{font:500 16px/1 var(--text);font-variant-numeric:tabular-nums}
.board{list-style:none;margin:0;padding:0}.board li{display:grid;grid-template-columns:28px 64px 1fr 60px;gap:8px;align-items:center;height:52px;border-bottom:1px solid var(--border)}.board b{font:800 28px/1 var(--display);font-stretch:60%;color:var(--text-muted)}.board span{font:500 16px/1 var(--text)}.board em{text-align:right}.board small{font:500 12px/1 var(--text);color:var(--text-muted);margin-left:3px}
.board i{height:12px;background:var(--raised);border-radius:3px;overflow:hidden}.board u{display:block;height:100%;background:var(--fat)}.board .me u{background:var(--primary)}.board .me b,.board .me span,.board .me em{color:var(--text-primary);font-weight:700}
.mrows{list-style:none;margin:0;padding:0}.mrows li{display:grid;grid-template-columns:56px 1fr auto;gap:12px;align-items:center;min-height:68px;border-bottom:1px solid var(--border)}.mrows time{font:500 12px/1.35 var(--text);color:var(--text-muted)}.mrows span{font:500 16px/1.3 var(--text)}.mrows em{display:flex;align-items:center;gap:8px;font:800 28px/1 var(--display);font-stretch:65%}.mrows .now em{color:var(--primary)}.mrows .done :is(span,em){color:var(--text-muted)}
.field{display:flex;align-items:center;gap:12px;height:56px;border-radius:var(--r-md);background:var(--raised);padding:0 16px;font:500 16px/1 var(--text)}.field span,.field em{color:var(--text-muted)}.field input{flex:1;min-width:0;text-align:right;font:700 20px/1 var(--display);color:var(--text-primary);background:none;border:0;outline:0}.field:focus-within{background:var(--border)}
.note{background:var(--surface);border-radius:var(--r-lg);padding:20px;display:grid;gap:8px}.note b{font:800 20px/1.1 var(--display);font-stretch:80%;text-transform:uppercase}.note p{margin:0 0 6px;font:400 16px/1.45 var(--text);color:var(--text-muted)}.note.err b{color:var(--danger)}
.cs-n{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-end}.cs-n .fill{font-family:var(--display);font-stretch:50%;font-weight:800;font-size:112px;line-height:.78;letter-spacing:.02em}

`;
export const js = `
document.querySelectorAll('[data-eat]').forEach(b=>b.onclick=()=>{const s=b.closest('.screen'),h=s.querySelector('.hero .fill');b.classList.toggle('ok');const on=b.classList.contains('ok');b.firstChild.textContent=on?'Lunch eaten':'Eat lunch';if(h){h.style.setProperty('--f',on?'60%':'32%');h.textContent=on?'1,325':'712';s.querySelector('[data-left]').textContent=on?'870':'1,483'}});
document.querySelectorAll('[data-log]').forEach(b=>{let n=2;b.onclick=()=>{const s=b.closest('.screen'),d=s.querySelectorAll('.sets span');n=n>=4?2:n+1;d.forEach((e,i)=>{e.className=i<n?'done':i===n?'now':'';e.innerHTML=i<n?d[0].innerHTML:i+1});const g=s.querySelector('[data-sets]');g.style.setProperty('--f',n*25+'%');g.textContent=n;s.querySelector('[data-setline]').textContent=n+' of 4 sets done';b.textContent=n>=4?'All 4 sets done':'Log set '+(n+1)}});
`;
