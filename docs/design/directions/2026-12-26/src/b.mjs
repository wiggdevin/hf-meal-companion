import { meals, ingredients, shop, club, target, left, got, trip } from "./data.mjs";
const n = (v) => v.toLocaleString("en-US");
const lunch = meals[2];
export default ({ icon, img }) => {
  const cut = (c, alt = "") => `<img src="${img(`food-art/${c}.webp`)}" alt="${alt}">`;
  const nav = (on) => `<nav class="nav" aria-label="Main">${[["Today", "Utensils"], ["Shop", "ShoppingBag"], ["Train", "Dumbbell"], ["Community", "Users"]]
    .map(([t, i]) => `<a href="#" ${t === on ? 'aria-current="page"' : ""}>${icon(i, 22)}<span>${t}</span></a>`).join("")}</nav>`;
  const icb = (i, label) => `<button class="icb" aria-label="${label}">${icon(i, 20)}</button>`;
  const bar = (m) => { const k = [m.p * 4, m.c * 4, m.f * 9]; return `<div class="mbar" role="img" aria-label="Protein ${m.p} g, carbs ${m.c} g, fat ${m.f} g"><i class="p" style="flex:${k[0]}"></i><i class="c" style="flex:${k[1]}"></i><i class="f" style="flex:${k[2]}"></i></div>`; };
  const macros = (m) => `<dl class="macros"><div class="p"><dt>Protein</dt><dd>${m.p}<small>g</small></dd></div><div class="c"><dt>Carbs</dt><dd>${m.c}<small>g</small></dd></div><div class="f"><dt>Fat</dt><dd>${m.f}<small>g</small></dd></div></dl>`;
  const card = (m) => `<article class="card"><div class="pic meal"><img src="${img(`meal-art/${m.photo}.webp`)}" alt="${m.title}"></div><div class="cap"><h3>${m.title}</h3><b>${m.kcal}<small>kcal</small></b></div></article>`;
  const prod = (s) => `<article class="prod ${s.got ? "got" : ""}"><div class="pic">${cut(s.cut, s.name)}<button aria-label="${s.name}: in the cart" aria-pressed="${!!s.got}" data-got>${icon("Check", 20)}</button></div><h3>${s.name}</h3><p>${s.qty}<b>$${s.price.toFixed(2)}</b></p></article>`;
  const drain = `<dl class="macros drain">${[["p", "Protein"], ["c", "Carbs"], ["f", "Fat"]].map(([k, l]) => `<div class="${k}"><i><u style="width:${Math.round((left[k] / target[k]) * 100)}%"></u></i><dt>${l}</dt><dd>${left[k]}<small>g</small></dd><p>left of ${target[k]}</p></div>`).join("")}</dl>`;

  const today = `<section class="screen" data-name="today">
    <header class="top"><b>Saturday</b><button class="chip">${icon("MessageCircle", 16)}Ask Dash</button></header>
    <div class="big1"><h1>${n(left.kcal)}</h1><p>kcal left today</p></div>
    <div class="capsule mod" style="top:270px">${drain}</div>
    <div class="shelfhead" style="top:434px"><h2>Next up</h2><span>Meal 3 of 5</span></div>
    <div class="solo" style="top:470px">${card(lunch)}</div>
    <div class="live"><span>Lunch<small>1:00 PM</small></span><button class="go" data-eat>Eat lunch</button></div>${nav("Today")}</section>`;

  const meal = `<section class="screen" data-name="meal">
    <header class="top">${icb("ArrowLeft", "Back")}${icb("Repeat2", "Swap this meal")}</header>
    <div class="hero"><img src="${img("meal-art/rice-bowl.webp")}" alt="Chicken, rice, broccoli and peppers in a bowl"></div>
    <h1 class="title-lg" style="top:364px">${lunch.title}</h1>
    <div class="portion" style="top:418px"><span>Chicken</span><div class="seg" role="group" aria-label="Chicken portion"><button aria-pressed="false">4 oz</button><button aria-pressed="true">5 oz</button><button aria-pressed="false">6 oz</button></div></div>
    <ul class="parts" style="top:470px">${ingredients.slice(1).map((i) => `<li><span>${i.name}</span><b>${i.amount} ${i.unit}</b></li>`).join("")}</ul>
    <div class="capsule dockcap">${macros(lunch)}<button class="go wide" data-eat>Eat lunch<em>${lunch.kcal} kcal</em></button></div></section>`;

  const set = `<section class="screen" data-name="set">
    <header class="top">${icb("X", "End workout")}<b class="clock">24:10</b>${icb("CirclePlay", "Watch the movement")}</header>
    <div class="clip" style="top:100px"><img src="${img("training-clips/goblet-squat-v1.jpg")}" alt="Goblet squat, standing with one dumbbell at the chest"></div>
    <h1 class="title-lg" style="top:362px">Goblet squat</h1>
    <div class="sethead" style="top:414px" aria-hidden="true"><span>Set</span><span>Weight, lb</span><span>Reps</span></div>
    <ol class="setrows" style="top:438px">${[1, 2].map((i) => `<li class="done"><b aria-label="Set ${i}, done">${icon("Check", 20)}</b><span>50</span><span>10</span></li>`).join("")}
      <li class="now"><b>3</b><div class="stp"><button aria-label="Less weight">${icon("Minus", 18)}</button><span>50</span><button aria-label="More weight">${icon("Plus", 18)}</button></div><div class="stp"><button aria-label="Fewer reps">${icon("Minus", 18)}</button><span>10</span><button aria-label="More reps">${icon("Plus", 18)}</button></div></li>
      <li><b>4</b><span>50</span><span>10</span></li></ol>
    <div class="capsule dockcap"><div class="restrow"><span data-l>Set 3 of 4<small>Last time 45 lb</small></span><b class="thin" data-r>10 reps</b></div><button class="go wide" data-log>Log set 3</button></div></section>`;

  const run = `<section class="screen" data-name="run">
    <header class="top">${icb("ChevronDown", "Keep running and go back")}<b>Easy run</b><span class="gps">GPS on</span></header>
    <div class="big1" style="top:112px"><h1>2.41</h1><div class="track light"><i style="width:60%"></i></div><p class="ends"><span>of 4 miles</span><span>1.59 to go</span></p></div>
    <div class="tiles" style="top:326px"><div class="tile"><span>Pace</span><b>8:42</b><small>min per mile</small></div><div class="tile"><span>Heart rate</span><b>148</b><small>bpm</small></div></div>
    <div class="capsule runcap"><div class="rl">${icon("Footprints", 20)}<span>Running</span></div><b class="thin xl">20:58</b><button class="go wide calm">${icon("Pause", 20)}Pause</button></div></section>`;

  const shopS = `<section class="screen" data-name="shop">
    <header class="top"><b>Shop</b><button class="chip">${icon("Plus", 16)}Add</button></header>
    <div class="chips" style="top:100px"><button class="chip">Produce${icon("Check", 16)}</button><button class="chip on">Protein</button><button class="chip">Pantry</button></div>
    <div class="gridp" style="top:160px">${shop.filter((s) => s.aisle === "Protein").map(prod).join("")}</div>
    <div class="live"><span>${got} of ${shop.length}<small>$${trip} trip</small></span><button class="go">Next aisle</button></div>${nav("Shop")}</section>`;

  const community = `<section class="screen" data-name="community">
    <header class="top"><b>Harbor Run Club</b>${icb("UserPlus", "Invite a friend")}</header>
    <p class="under" style="top:88px">Miles in December</p>
    <ol class="names" style="top:112px">${club.map(([w, m]) => `<li class="${w === "You" ? "me" : ""}"><span>${w}</span><b>${m.toFixed(1)}</b></li>`).join("")}</ol>
    <div class="tiles" style="top:468px"><div class="tile photo"><img src="${img("training-clips/worlds-greatest-stretch-v1.jpg")}" alt="A stretch after a run"><span>Priya, 18 min</span></div><div class="tile yel"><span>Your longest run</span><b>6.2</b><small>miles, a new best</small></div></div>
    <div class="live"><span>12.6<small>miles to your 40</small></span><button class="go">Start a run</button></div>${nav("Community")}</section>`;

  const comps = [
    ["Live capsule", "One black capsule holds whatever is happening now. Only one on a screen.", `<div class="cs"><div class="live st"><span>Lunch<small>1:00 PM</small></span><button class="go">Eat lunch</button></div><div class="live st"><span>Rest<small>0:48 left</small></span><button class="go">Skip rest</button></div><div class="live st"><span>${got} of ${shop.length}<small>$${trip} trip</small></span><button class="go">Next aisle</button></div></div>`],
    ["Buttons", "Yellow on black starts things. Black on white confirms them.", `<div class="cs"><button class="btn">Save plan</button><button class="btn busy" aria-busy="true">${icon("LoaderCircle", 18)}Saving</button><button class="btn ok">${icon("Check", 20)}Plan saved</button><button class="btn bad">${icon("RotateCcw", 18)}Not saved. Try again</button><button class="btn soft">Swap meal</button><button class="btn quiet">Skip lunch</button></div>`],
    ["Food cards", "A meal is a photo. A single food is a cut-out on a pale shelf, with a circle to check off.", `<div class="cs two">${card(meals[4])}${prod(shop.find((s) => s.name === "Salmon fillet"))}</div>`],
    ["Macro module", "Macro colours only appear on black. Each part is its share of the calories.", `<div class="capsule st">${bar(lunch)}${macros(lunch)}</div>`],
    ["Tiles", "Grey until you earn it. A tile turns yellow for a goal met or a new best. Ice is for water and rest.", `<div class="tiles st"><div class="tile"><span>Pace</span><b>8:42</b><small>min per mile</small></div><div class="tile yel"><span>Longest run</span><b>6.2</b><small>miles, a new best</small></div><div class="tile ice"><span>Water</span><b>48</b><small>oz of 80</small></div><div class="tile"><span>Heart rate</span><b>148</b><small>bpm</small></div></div>`],
    ["Portion picker", "Sizes, picked the way you pick a shoe size.", `<div class="seg st"><button aria-pressed="false">4 oz</button><button aria-pressed="true">5 oz</button><button aria-pressed="false">6 oz</button></div>`],
    ["Chips and field", "A focused field turns white with a soft shadow. No ring, no box.", `<div class="cs"><div class="wrap"><button class="chip on">High protein</button><button class="chip">Under 20 min</button><button class="chip">No cook</button></div><label class="field"><span>Weight</span><input value="172.4" inputmode="decimal" aria-label="Weight in pounds"><em>lb</em></label></div>`],
    ["Empty and error", "Say what goes here and the next step.", `<div class="cs"><div class="note"><b>No meals yet</b><p>Pick the foods you like and the day fills in.</p><button class="btn">Pick foods</button></div><div class="note err"><b>Could not load Thursday</b><p>Your logged meals are safe on this phone.</p><button class="btn soft">Try again</button></div></div>`],
  ];
  return { screens: [["Today", today], ["Meal", meal], ["Log a set", set], ["Live run", run], ["Shop", shopS], ["Community", community]], comps };
};
export const css = `
body{background:#E9EBED;color:var(--text-primary)}
.sheet>header h1,.sheet>h2{font-weight:600;letter-spacing:-.045em;line-height:1}
.screen{background:var(--background);color:var(--text-primary)}
.screen>*{position:absolute;left:16px;right:16px}
.top{top:44px;height:44px;display:flex;align-items:center;justify-content:space-between}.top b{font-size:20px;font-weight:600;letter-spacing:-.02em}.top .clock{font-variant-numeric:tabular-nums}
.icb{width:44px;height:44px;border-radius:999px;background:var(--surface);display:grid;place-items:center}
.gps{font:500 14px/1 var(--text);color:var(--text-muted)}
.chip{display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 16px;border-radius:999px;background:var(--surface);font:600 14px/1 var(--text);white-space:nowrap}.chip.on{background:var(--primary);color:var(--on-primary)}
.chips{display:flex;gap:8px;overflow-x:auto;right:0!important;padding-right:16px}
.big1{top:104px}.big1 h1,.sheet .big1 h1{font-weight:300;font-size:136px;line-height:.86;letter-spacing:-.045em;margin:0 0 0 -7px;font-variant-numeric:lining-nums}.big1 p{margin:22px 0 0;font:500 16px/1.2 var(--text);color:var(--text-muted)}
.capsule{background:var(--capsule);color:var(--on-primary);border-radius:var(--r-lg);padding:20px}
.st{position:static!important}.big1 .ends{display:flex;justify-content:space-between;margin-top:12px}.big1 .track{margin-top:24px}.track.light{background:var(--surface)}.track.light i{background:var(--primary)}
.mbar{display:flex;gap:4px;height:14px;margin-bottom:16px}.mbar i{border-radius:7px}.mbar .p{background:var(--protein)}.mbar .c{background:var(--carbs)}.mbar .f{background:var(--fat)}
.macros{display:grid;grid-template-columns:repeat(3,1fr);margin:0}.macros dt{font:500 14px/1 var(--text);color:var(--on-primary-muted);display:flex;align-items:center;gap:6px;margin-bottom:8px}.macros dt:before{content:"";width:8px;height:8px;border-radius:9px;background:var(--k)}.macros .p{--k:var(--protein)}.macros .c{--k:var(--carbs)}.macros .f{--k:var(--fat)}
.macros dd{margin:0;font:500 28px/1 var(--display);letter-spacing:-.03em}.macros small,.cap small{font:500 14px/1 var(--text);letter-spacing:0;margin-left:3px;opacity:.7}
.shelfhead{display:flex;justify-content:space-between;align-items:baseline}.sheet .shelfhead h2{font:600 20px/1.2 var(--display);letter-spacing:-.02em;margin:0}.shelfhead span{font:500 14px/1 var(--text);color:var(--text-muted)}
.drain i{display:block;height:10px;border-radius:9px;background:var(--track);overflow:hidden;margin-bottom:14px}.drain u{display:block;height:100%;border-radius:9px;background:var(--k)}.drain{gap:14px}.drain p{margin:6px 0 0;font:500 14px/1.2 var(--text);color:var(--on-primary-muted)}
.pic.meal{overflow:hidden}.pic.meal img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 55%;filter:none}.solo .pic{height:142px;border-radius:var(--r-lg)}.solo h3{font-size:20px}.pic{position:relative;height:152px;border-radius:var(--r-md);background:var(--surface);display:grid;place-items:center}.pic img{width:128px;height:128px;object-fit:contain;filter:drop-shadow(0 14px 12px rgb(11 11 12/.2))}
.cap{display:grid;grid-template-columns:1fr auto;gap:4px 8px;padding:10px 4px 0}.cap b{font:600 16px/1.2 var(--display);white-space:nowrap}.cap h3{margin:0;font:600 16px/1.2 var(--display);letter-spacing:-.015em}
.live{bottom:88px;height:72px;border-radius:999px;background:var(--capsule);color:var(--on-primary);display:flex;align-items:center;justify-content:space-between;padding:0 8px 0 28px;box-shadow:0 18px 36px -14px rgb(11 11 12/.45)}.live.st{box-shadow:none}
.live>span{font:600 16px/1.2 var(--text)}.live small,.restrow small{display:block;font:500 14px/1.25 var(--text);color:var(--on-primary-muted)}
.go{height:56px;padding:0 26px;border-radius:999px;background:var(--yellow);color:var(--text-primary);font:600 16px/1 var(--text);display:flex;align-items:center;justify-content:center;gap:10px;transition:transform .16s,background .2s}.go:active,.btn:active{transform:scale(.97)}.go.wide{width:100%}.go em{margin-left:auto}.go:has(em){justify-content:flex-start}.go.ok{background:var(--on-primary)}
.nav{left:8px!important;right:8px!important;bottom:0;height:80px;display:flex;padding-bottom:14px}.nav a{flex:1;display:flex;flex-direction:column;gap:5px;align-items:center;justify-content:center;font:500 12px/1 var(--text);color:var(--text-muted);text-decoration:none}.nav a[aria-current]{color:var(--text-primary);font-weight:700}
.hero{top:100px;height:248px;border-radius:var(--r-lg);overflow:hidden}.hero img{width:100%;height:100%;object-fit:cover;object-position:50% 58%}
.seg{display:flex;justify-content:center;gap:8px}.seg button{height:44px;min-width:76px;border-radius:999px;background:var(--surface);font:600 14px/1 var(--text)}.seg [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.seg.st{justify-content:flex-start}
.title-lg,.sheet .title-lg{margin:0;font:600 40px/1.02 var(--display);letter-spacing:-.035em;text-wrap:balance}.ctr{text-align:center}
.portion{display:flex;align-items:center;justify-content:space-between;font:600 16px/1 var(--text)}.portion .seg button{min-width:64px}.parts{list-style:none;margin:0;padding:0}.parts li{display:flex;justify-content:space-between;align-items:center;height:48px;border-top:1px solid var(--border);font:500 16px/1.2 var(--text)}.parts b{font-weight:600}
.dockcap{left:8px!important;right:8px!important;bottom:8px;display:grid;gap:18px;padding:22px 16px 28px;border-radius:36px}.dockcap .macros{padding:0 8px}
.clip{height:246px;border-radius:var(--r-lg);overflow:hidden}.clip img{width:100%;height:100%;object-fit:cover;object-position:50% 17%}
.setrows{list-style:none;margin:0;padding:0}.sethead,.setrows li{display:grid;grid-template-columns:28px 1fr 1fr;gap:8px;align-items:center;text-align:center}.sethead{font:500 14px/1.2 var(--text);color:var(--text-muted)}.setrows b,.sethead span:first-child{text-align:left}.setrows li{height:42px;font:500 16px/1 var(--text);color:var(--text-muted)}.setrows .now{color:var(--text-primary);height:60px}.setrows .done{color:var(--text-primary)}.setrows b{font-weight:600}
.stp{display:flex;align-items:center;justify-content:space-between;height:52px;border-radius:999px;background:var(--surface);font-weight:600;padding:0 2px}.stp button{flex:none;width:44px;height:44px;display:grid;place-items:center}
.restrow{display:flex;justify-content:space-between;align-items:center;padding:0 8px}.restrow span{font:600 16px/1.2 var(--text)}.thin{font:300 64px/.9 var(--display);letter-spacing:-.05em;font-variant-numeric:tabular-nums}.xl{font-size:128px;letter-spacing:-.045em;margin-left:-5px}
.track{height:10px;border-radius:9px;background:var(--track);overflow:hidden}.track i{display:block;height:100%;border-radius:9px;background:var(--yellow);transition:width .5s}.track.tall{height:20px;border-radius:12px}.track.tall i{border-radius:12px}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:10px}.tile{height:164px;border-radius:var(--r-lg);padding:18px;display:flex;flex-direction:column;position:relative;overflow:hidden}.tile span{font:600 14px/1 var(--text)}.tile b{margin-top:auto;font:300 64px/.95 var(--display);letter-spacing:-.06em}.tile small{font:500 14px/1.2 var(--text);margin-top:6px}.tile{background:var(--surface)}.comp .tile{background:var(--background)}.tile.yel,.comp .tile.yel{background:var(--yellow)}.tile.ice,.comp .tile.ice{background:var(--ice)}.under{margin:0;font:500 14px/1.2 var(--text);color:var(--text-muted)}.go.calm{background:var(--on-primary)}
.tile.photo{color:#fff;justify-content:flex-end}.tile.photo img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 40%}.tile.photo:after{content:"";position:absolute;inset:50% 0 0;background:linear-gradient(transparent,rgb(11 11 12/.7))}.tile.photo span{position:relative;z-index:1}
.runcap{left:8px!important;right:8px!important;top:506px;bottom:8px;border-radius:36px;display:flex;flex-direction:column;padding:24px 16px 28px}.runcap>*{margin-left:8px;margin-right:8px}.runcap .xl{margin:26px 3px 24px}.runcap p{margin:12px 8px 0;font:500 14px/1.2 var(--text);color:var(--on-primary-muted)}.runcap .go{margin:auto 0 0;height:64px}.rl{display:flex;gap:10px;align-items:center;font:600 16px/1 var(--text)}
.gridp{display:grid;grid-template-columns:1fr 1fr;gap:18px 12px}.prod .pic{height:166px}.prod .pic img{width:132px;height:132px}.prod .pic button{position:absolute;right:8px;bottom:8px;width:44px;height:44px;border-radius:99px;background:var(--background);border:2px solid var(--primary);color:var(--on-primary);display:grid;place-items:center;transition:background .2s}.prod button svg{opacity:0}.prod.got button svg{opacity:1}.prod.got button{background:var(--primary)}.prod.got .pic img{opacity:.38}
.prod h3{margin:10px 4px 2px;font:600 16px/1.2 var(--display);letter-spacing:-.015em}.prod p{margin:0 4px;display:flex;justify-content:space-between;font:500 14px/1.3 var(--text);color:var(--text-muted)}.prod p b{color:var(--text-primary);font-weight:600}
.names{list-style:none;margin:0;padding:0 4px 0 0}.names li{display:flex;justify-content:space-between;align-items:baseline;font:500 52px/1.28 var(--display);letter-spacing:-.05em;color:var(--text-muted)}.names b{font-weight:300}.names .me{color:var(--text-primary);font-weight:700}
.btn{height:56px;width:100%;border-radius:999px;background:var(--primary);color:var(--on-primary);font:600 16px/1 var(--text);display:flex;align-items:center;justify-content:center;gap:10px;transition:transform .16s}.btn.soft{background:var(--background)}.btn.soft,.btn.quiet{color:var(--text-primary)}.btn.quiet{background:none;height:44px}.btn.ok{background:var(--background);color:var(--text-primary);box-shadow:inset 0 0 0 2px var(--primary)}.btn.bad{background:var(--background);color:var(--danger)}.btn.busy{background:var(--text-muted)}
.cs.two{grid-template-columns:repeat(2,minmax(0,1fr))}.comp .pic,.comp .chip:not(.on),.comp .seg [aria-pressed=false]{background:var(--background)}
.field{display:flex;align-items:center;gap:12px;height:56px;border-radius:var(--r-md);background:var(--surface);padding:0 16px;font:500 16px/1 var(--text);transition:.2s}.field span,.field em{color:var(--text-muted)}.field input{flex:1;min-width:0;text-align:right;font:600 20px/1 var(--display);background:none;border:0;outline:0;color:inherit}.field:focus-within{background:var(--background);box-shadow:0 10px 24px -12px rgb(11 11 12/.3)}
.note{background:var(--background);border-radius:var(--r-lg);padding:24px;display:grid;gap:8px}.note b{font:600 20px/1.2 var(--display);letter-spacing:-.02em}.note p{margin:0 0 6px;font:400 16px/1.45 var(--text);color:var(--text-muted)}.note.err b{color:var(--danger)}
`;
export const js = `
document.querySelectorAll('[data-eat]').forEach(b=>b.onclick=()=>{b.classList.toggle('ok');const on=b.classList.contains('ok');b.firstChild.textContent=on?'Lunch eaten':'Eat lunch';const h=b.closest('.screen').querySelector('.big1 h1');if(h)h.textContent=on?'870':'1,483'});
document.querySelectorAll('[data-got]').forEach(b=>b.onclick=()=>b.setAttribute('aria-pressed',b.closest('.prod').classList.toggle('got')));
document.querySelectorAll('.seg button').forEach(b=>b.onclick=()=>b.parentNode.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b)));
document.querySelectorAll('[data-log]').forEach(b=>b.onclick=()=>{const c=b.closest('.capsule'),on=b.classList.toggle('calm');b.textContent=on?'Skip rest':'Log set 3';c.querySelector('[data-l]').innerHTML=on?'Rest<small>Set 3 logged</small>':'Set 3 of 4<small>Last time 45 lb</small>';c.querySelector('[data-r]').textContent=on?'1:30':'10 reps'});
`;
