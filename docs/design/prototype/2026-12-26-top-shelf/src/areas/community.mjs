// Community screens. The club, its people and its posts are invented. People show as initials, never as faces.
export const state = {
  "c.post": "stretch", "c.who": "maya", "c.dm": "mutual", "c.focus": "Running", "c.when": "Sun", "c.pic": "oats",
  "c.f.theo": "1", "c.f.priya": "1", "c.f.nora": "1",
  "c.save.tacos": "1", "c.save.stretch": "1", "c.save.pasta": "1", "c.save.salad": "1",
  "c.save.oats": "1", "c.save.poke": "1", "c.save.turkey": "1", "c.save.stew": "1", "c.save.shrimp": "1",
};

export default ({ icon, photo, clip, ib, nav, cap }) => {
  const S = {};
  const none = (keys) => keys.map((k) => `!${k}`).join(" & ");
  const back = (to, label = "Back") => ib(to, "ArrowLeft", label, "data-back");

  const posts = {
    stretch: { who: "Priya", pic: clip("worlds-greatest-stretch", "The world's greatest stretch, a low lunge with one arm reaching up"), title: "18 minutes of stretching", text: "Did this after the long run. My hips feel a lot better.", likes: 14, when: "Today, 9:10 AM",
      talk: [["Maya", "Saving this for Sunday.", "Priya", "Do the left side first. Trust me."], ["Sam", "How long do you hold it?", "Priya", "Five slow breaths."]] },
    tacos: { who: "Theo", pic: photo("tacos-burrito", "Two beef tacos with beans, tomato and white cheese"), title: "Friday beef tacos", text: "Three tortillas and the good cheese. Worth it after 6 miles.", likes: 23, when: "Yesterday, 7:40 PM",
      talk: [["Nora", "That looks so good.", "Theo", "Lime at the end is the trick."], ["Jon", "What beef did you use?", "Theo", "90 percent lean, 200 g."]] },
    oats: { who: "Nora", pic: photo("oats-porridge", "A bowl of oats with banana and berries"), title: "Oats before the miles", text: "Banana and berries. Ready in five minutes.", likes: 9, when: "Today, 6:55 AM",
      talk: [["Theo", "Do you cook them the night before?", "Nora", "No, just hot water and a lid."]] },
    poke: { who: "Sam", pic: photo("sushi-poke", "A tuna poke bowl with avocado and vegetables"), title: "Lunch that cost $7.60", text: "Tuna, rice and whatever was left in the drawer.", likes: 17, when: "Thursday",
      talk: [["Maya", "Under $8 is hard to beat.", "Sam", "Canned tuna works too."]] },
    pasta: { who: "Maya", pic: photo("pasta", "A plate of tomato pasta with basil"), title: "Night before pasta", text: "Big plate before the Sunday run.", likes: 31, when: "Last Saturday",
      talk: [["Jon", "I am coming over next week.", "Maya", "Bring bread."]] },
    salad: { who: "Jon", pic: photo("salad", "A leaf salad with avocado and tomato"), title: "Green and quick", text: "Ten minutes, one bowl, no stove.", likes: 6, when: "Tuesday",
      talk: [["Priya", "Add beans and it is a meal.", "Jon", "Good call."]] },
    turkey: { who: "Nora", pic: photo("turkey", "Sliced turkey with roast vegetables and gravy"), title: "Holiday turkey, round two", text: "Leftovers, and nobody is sorry.", likes: 19, when: "Today, 8:05 AM",
      talk: [["Sam", "Save me a plate.", "Nora", "Too late."]] },
    stew: { who: "Theo", pic: photo("soup-stew", "A bowl of beef stew with potatoes and carrots"), title: "Stew for a cold week", text: "One pot, four dinners.", likes: 27, when: "Wednesday",
      talk: [["Priya", "How long on the stove?", "Theo", "About 40 minutes."]] },
    shrimp: { who: "Sam", pic: photo("shrimp", "Grilled shrimp skewers on rice with lemon"), title: "Skewers on rice", text: "Fast, cheap enough, very good.", likes: 12, when: "Monday",
      talk: [["Maya", "Lemon on top, yes.", "Sam", "Always."]] },
  };
  const like = (id, cls = "act") => `<button class="${cls}" data-toggle="c.like.${id}" data-on="c.like.${id}=1" aria-label="Like">${icon("Heart", 22)}<span data-if="!c.like.${id}">${posts[id].likes}</span><span data-if="c.like.${id}">${posts[id].likes + 1}</span></button>`;
  const save = (id, cls = "act") => `<button class="${cls}" data-toggle="c.save.${id}" data-on="c.save.${id}=1" aria-label="Save">${icon("Bookmark", 22)}<span data-if="!c.save.${id}">Save</span><span data-if="c.save.${id}">Saved</span></button>`;
  const follow = (k, name) => `<button class="chip fw" data-toggle="c.f.${k}" data-on="c.f.${k}=1" aria-label="Follow ${name}"><span data-if="!c.f.${k}">Follow</span><span data-if="c.f.${k}">Following</span></button>`;
  const tabs = (on) => `<nav class="strip" aria-label="Community">${[["community", "Miles"], ["feed", "For you"], ["following", "Following"], ["discover", "Discover"], ["clubs", "Clubs"]].map(([id, t]) => `<a class="chip" href="#${id}"${id === on ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav>`;

  S.community = {
    html: `<div class="top"><h1 class="t3"><a href="#club">Harbor Run Club${icon("ChevronRight", 20)}</a></h1><div class="two">${ib("messages", "MessageCircle", "Messages")}${ib("invite", "UserPlus", "Invite a friend")}</div></div>
${tabs("community")}<p class="lab un">Miles in December</p>
<ol class="names"><li><a href="#chat" data-set="c.who=maya;c.read=1"><span>Maya</span><b>31.2</b></a></li><li><a href="#profile"><span>Theo</span><b>28.0</b></a></li><li class="me"><a href="#profile-you"><span>You</span><b>27.4</b></a></li><li><a href="#post" data-set="c.post=stretch"><span>Priya</span><b>22.6</b></a></li><li><button data-toggle="c.cheer" data-on="c.cheer=1" aria-label="Cheer Jon on"><span>Jon<em data-if="c.cheer">${icon("ThumbsUp", 18)}Cheered</em><em class="hint" data-if="!c.cheer">${icon("ThumbsUp", 18)}Cheer</em></span><b>19.1</b></button></li></ol>
<div class="tiles"><a class="ph" href="#post" data-set="c.post=stretch">${clip("worlds-greatest-stretch", "A low lunge stretch with one arm reaching up")}<span>Priya's stretch</span></a><a class="yl" href="#challenge"><span>Your longest run</span><b>6.2</b><small>miles, a new best</small></a></div>
<div class="foot">${cap("12.6", "miles to your 40", "run", "Start a run")}${nav("community")}</div>`,
    css: `h1 a{display:flex;align-items:center;gap:4px;min-height:44px}.strip{gap:4px}.strip .chip{flex:1 0 auto;padding:0 10px}.two{display:flex;gap:8px}.un{margin:18px 0 2px!important}
.names a,.names button{display:flex;width:100%;justify-content:space-between;align-items:center;min-height:64px;color:var(--text-muted)!important}.names span{display:flex;align-items:center;gap:12px;font:600 52px/1 var(--text);letter-spacing:-.045em}.names b{font:300 52px/1 var(--text);letter-spacing:-.045em;font-variant-numeric:lining-nums tabular-nums}.names .me a{color:var(--text-primary)!important}.names .me span{font-weight:800}.names em{display:flex;align-items:center;gap:6px;padding:8px 12px;border-radius:99px;background:var(--yellow);color:var(--text-primary);font:600 14px/1 var(--text);letter-spacing:0}.names em.hint{background:var(--surface)}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:16px 0 0}.tiles a{position:relative;height:164px;border-radius:32px;overflow:hidden}.ph{background:var(--capsule)}.ph img{width:100%;height:100%;object-fit:cover;object-position:50% 45%}.ph span{position:absolute;left:10px;bottom:10px;padding:9px 13px;border-radius:99px;background:var(--background);font:600 14px/1 var(--text)}.yl{display:flex;flex-direction:column;justify-content:space-between;background:var(--yellow);padding:18px}.yl span,.yl small{font:600 14px/1.2 var(--text)}.yl b{font:300 64px/.9 var(--text);letter-spacing:-.045em}`,
  };

  S["community-join"] = {
    html: `<div class="top">${ib("community", "X", "Close", "data-back")}<span class="lab">18 and older</span></div><h1 class="t1">Join the community</h1>
<dl><div><dt>Only you</dt><dd>see your meals, weight, targets and plan. Joining does not change that.</dd></div><div><dt>Members</dt><dd>see what you post, say and like. Nothing is posted for you.</dd></div><div><dt>Any time</dt><dd>you can leave. Your plan stays right where it is.</dd></div></dl>
<div class="foot"><a class="btn" href="#community-age">Start joining</a><a class="btn soft" href="#community-learn">Stay private and learn</a></div>`,
    css: `dl{margin:24px 0 0}dl div{border-top:3px solid var(--primary);padding:14px 0 24px}dt{font:300 48px/1 var(--text);letter-spacing:-.045em}dd{margin:8px 0 0;font:500 16px/1.45 var(--text);color:var(--text-muted);max-width:30ch}`,
  };

  const minor = Array.from({ length: 18 }, (_, i) => 2009 + i);
  const adult = Array.from({ length: 89 }, (_, i) => 1920 + i);
  const filled = "c.mm & c.dd & c.yr";
  S["community-age"] = {
    html: `<div class="top">${back("community-join")}<span class="lab">Step 1 of 3</span></div><h1 class="t1">When were you born?</h1><p class="soft sub">We only use this to check that you are 18 or older.</p>
<div class="dob">${[["mm", "Month", "MM", 2], ["dd", "Day", "DD", 2], ["yr", "Year", "YYYY", 4]].map(([k, l, p, n]) => `<label class="${k}"><input data-key="c.${k}" inputmode="numeric" maxlength="${n}" placeholder="${p}" autocomplete="off"><span>${l}</span></label>`).join("")}</div>
${minor.map((y) => `<div class="no" data-if="c.mm & c.dd & c.yr=${y}"><p class="t3">The community is for adults</p><p>You need to be 18 to join. Your plan and guides are all still yours.</p></div>`).join("")}
<div class="foot">${adult.map((y) => `<a class="btn" href="#community-setup" data-if="${filled} & c.yr=${y}">Continue</a>`).join("")}<button class="btn soft wide" data-if="${filled} & ${[...adult, ...minor].map((y) => `c.yr!=${y}`).join(" & ")}" data-toast="Type all four numbers of the year">Continue</button>${["!c.mm", "c.mm & !c.dd", "c.mm & c.dd & !c.yr"].map((c) => `<button class="btn soft wide" data-if="${c}" data-toast="Fill in month, day and year">Continue</button>`).join("")}<a class="btn soft" href="#community-learn">Read the guides instead</a></div>`,
    css: `.sub{margin:12px 0 0!important}.dob{display:grid;grid-template-columns:1fr 1fr 1.6fr;gap:8px;margin:28px 0 0}.dob label{display:flex;flex-direction:column;align-items:center;justify-content:space-between;height:clamp(176px,34vh,300px);padding:20px 4px 16px;border-radius:32px;background:var(--surface);min-width:0}.dob input{width:100%;min-width:0;height:100px;border:0;background:none;text-align:center;font:300 40px/1 var(--text);letter-spacing:-.04em;color:var(--text-primary)}.dob input::placeholder{color:var(--text-muted)}.dob label:focus-within{background:var(--background);box-shadow:0 12px 32px -8px rgb(11 11 12/.2)}.dob span{font:600 14px/1 var(--text);color:var(--text-muted)}
.no{margin:20px 0 0;padding:20px;border-radius:32px;background:var(--ice)}.no p+p{margin-top:6px}.wide{width:calc(100% - 16px)}`,
  };

  S["community-setup"] = {
    html: `<div class="top">${back("community-age")}<span class="lab">Step 2 of 3</span></div><h1 class="t2">Your handle</h1>
<label class="h"><em>@</em><input data-key="c.handle" maxlength="24" placeholder="yourname" autocapitalize="off" autocomplete="off" spellcheck="false" aria-label="Handle"></label>
<p class="soft">3 to 24 letters, numbers or underscores.</p>
<label class="nm"><span class="lab">Name people see</span><input class="in" data-key="c.name" placeholder="First name is enough" autocomplete="off"></label>
<div class="see"><p class="lab">On your posts</p><p class="t2" data-text="c.name" data-or="Your name"></p><p class="soft">@<span data-text="c.handle" data-or="yourname"></span></p></div>
<div class="foot"><a class="btn" href="#community-tribe" data-if="c.handle">Continue</a><button class="btn soft wide" data-if="!c.handle" data-toast="Type a handle first">Continue</button></div>`,
    css: `.h{display:flex;align-items:center;gap:4px;margin:20px 0 10px;border-bottom:3px solid var(--primary)}.h em{font:300 48px/1 var(--text);color:var(--text-muted)}.h input{flex:1;min-width:0;height:80px;border:0;background:none;font:600 48px/1.1 var(--text);letter-spacing:-.045em;color:inherit}.h input::placeholder{color:var(--text-muted)}
.nm{display:grid;gap:8px;margin:28px 0 0}.see{margin:28px 0 0;padding:20px;border-radius:32px;border:1px solid var(--border);overflow-wrap:anywhere}.see .t2{margin:8px 0 2px!important}.wide{width:calc(100% - 16px)}`,
  };

  S["community-tribe"] = {
    html: `<div class="top">${back("community-setup")}<span class="lab">Step 3 of 3</span></div><h1 class="t3">Choose your tribe</h1><p class="soft">Just a dash of one. You can change it later.</p>
<div class="tr"><button data-set="c.tribe=Sugar" data-on="c.tribe=Sugar"><b>Sugar</b><span>You lean sweet</span></button><button data-set="c.tribe=Salt" data-on="c.tribe=Salt"><b>Salt</b><span>You lean salty</span></button></div>
<p class="soft rules">Keep it about food, training and health. Be kind. No shaming.</p>
<div class="foot"><a class="btn" href="#community" data-if="c.tribe" data-set="c.joined=1" data-toast="You joined the community">Join the community</a><button class="btn soft wide" data-if="!c.tribe" data-toast="Pick Sugar or Salt">Join the community</button></div>`,
    css: `.tr{display:grid;gap:10px;margin:20px 0}.tr button{display:flex;flex-direction:column;justify-content:center;gap:22px;height:188px;padding:0 24px;border-radius:32px;background:var(--surface);text-align:left}.tr b{font:600 clamp(80px,26vw,112px)/.9 var(--text);letter-spacing:-.06em}.tr span{font:600 16px/1 var(--text);color:var(--text-muted)}.tr [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.tr [aria-pressed=true] span{color:var(--on-primary-muted)}.rules{text-align:center}.wide{width:calc(100% - 16px)}`,
  };

  const card = (id, extra = "") => { const p = posts[id]; return `<article><a class="pic" href="#post" data-set="c.post=${id}">${p.pic}<span><i>${p.who[0]}</i>${p.who}</span></a><div class="under"><h2 class="t2">${p.title}</h2><p class="soft">${p.text}</p>${extra}<div class="acts">${like(id)}<a class="act" href="#post" data-set="c.post=${id}" aria-label="Replies">${icon("MessageCircle", 22)}${p.talk.length * 2}</a>${save(id)}<a class="act more" href="#report" data-set="c.post=${id};c.sent=;c.reason=" aria-label="Report this post">${icon("Ellipsis", 22)}</a></div></div></article>`; };
  const mine = { oats: photo("oats-porridge", "A bowl of oats with banana and berries"), bowl: photo("rice-bowl", "A chicken rice bowl with vegetables"), pasta: posts.pasta.pic };
  S.feed = {
    html: `<div class="top">${back("community")}<h1 class="t3">For you</h1>${ib("post-new", "Plus", "New post", 'data-set="c.posted="')}</div>
<article data-if="c.posted">${Object.entries(mine).map(([k, v]) => `<div class="pic" data-if="c.shown=${k}">${v}<span><i>Y</i>You</span></div>`).join("")}<div class="under"><p class="t2" data-text="c.caption"></p><p class="soft">Posted just now. Members can see it.</p></div></article>
${card("tacos", `<a class="fit" href="#recipe-adapt" data-set="c.post=tacos"><b>742<small>kcal</small></b><span>Make it fit you</span>${icon("ArrowRight", 22)}</a>`)}${card("stretch")}${card("oats")}${card("poke")}
<div class="end"><p class="t3">You are all caught up</p><a class="btn soft" href="#discover">Find more people</a></div>`,
    css: `article{margin:0 -16px 28px!important}.pic{display:block;position:relative;height:430px;background:var(--capsule);overflow:hidden}.pic img{width:100%;height:100%;object-fit:cover}.pic span{position:absolute;left:16px;top:16px;display:flex;align-items:center;gap:10px;min-height:44px;padding:4px 18px 4px 4px;border-radius:99px;background:var(--background);color:var(--text-primary);font:600 14px/1 var(--text)}.pic i{display:grid;place-items:center;width:36px;height:36px;border-radius:99px;background:var(--primary);color:var(--on-primary)}
.under{position:relative;margin-top:-32px;padding:22px 16px 0;border-radius:32px 32px 0 0;background:var(--background)}.under .soft{margin-top:6px}.acts{display:flex;gap:6px;margin-top:12px}.act{display:flex;align-items:center;justify-content:center;gap:8px;min-width:44px;height:44px;padding:0 12px;border-radius:99px;background:var(--surface);font:600 14px/1 var(--text)}.act[aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.more{margin-left:auto}
.fit{display:flex;align-items:center;gap:12px;margin-top:14px;padding:8px 20px;min-height:72px;border-radius:99px;background:var(--capsule);color:var(--on-primary)!important}.fit b{font:300 32px/1 var(--text);letter-spacing:-.04em;white-space:nowrap}.fit small{font:500 14px/1 var(--text);margin-left:3px;color:var(--on-primary-muted)}.fit span{font:600 16px/1.2 var(--text);color:var(--yellow)}.fit svg{margin-left:auto}
.end{display:grid;gap:14px;justify-items:center;padding:8px 0 40px}`,
  };

  const fp = (k, name, id, note) => `<li><div class="who"><i>${name[0]}</i><b>${k === "theo" ? `<a href="#profile">${name}</a>` : name}</b>${follow(k, name)}</div><a class="shot" href="#post" data-set="c.post=${id}">${posts[id].pic}<span>${note}</span></a></li>`;
  S.following = {
    html: `<div class="top">${back("community")}<h1 class="t3">Following</h1>${ib("discover", "Search", "Find people")}</div>
<ul>${fp("theo", "Theo", "tacos", "Beef tacos, yesterday")}${fp("priya", "Priya", "stretch", "Stretching, today")}${fp("nora", "Nora", "oats", "Oats, today")}</ul>
<a class="btn soft" href="#community-empty">See an empty feed</a><div class="foot"></div>`,
    css: `ul{margin-bottom:20px!important}li{display:grid;grid-template-columns:116px minmax(0,1fr);gap:12px;padding:12px 0;border-top:1px solid var(--border)}.who{display:flex;flex-direction:column;align-items:flex-start}.who i{display:grid;place-items:center;width:64px;height:64px;border-radius:99px;background:var(--surface);font:300 32px/1 var(--text)}.who b{font:600 20px/1.2 var(--text);margin:8px 0;min-height:24px}.who b a{display:flex;align-items:center;min-height:44px;margin:-10px 0;text-decoration:underline;text-underline-offset:4px}.who .fw{padding:0 12px;margin-top:auto}.fw[aria-pressed=true]{background:var(--background);color:var(--text-primary)!important;box-shadow:inset 0 0 0 2px var(--primary)}
.shot{position:relative;display:block;height:196px;border-radius:20px;overflow:hidden;background:var(--capsule)}.shot img{width:100%;height:100%;object-fit:cover}.shot span{position:absolute;left:8px;bottom:8px;right:8px;width:max-content;max-width:calc(100% - 16px);padding:8px 12px;border-radius:12px;background:var(--background);font:600 14px/1.2 var(--text)}`,
  };

  const tile = (cls, tags, id, label, sub) => `<a class="${cls}" data-tags="${tags}" data-k="${label}" href="#post" data-set="c.post=${id}">${posts[id].pic}<span><b>${label}</b><small>${sub}</small></span></a>`;
  S.discover = {
    html: `<div class="top">${back("community")}<h1 class="t3">Discover</h1>${ib("saved-posts", "Bookmark", "Saved posts")}</div>
<div class="strip">${[["cheap", "Under $8"], ["protein", "High protein"], ["quick", "Quick"], ["routine", "Routines"]].map(([t, l]) => `<button class="chip" data-tag="cdis:${t}" aria-pressed="false">${l}</button>`).join("")}</div>
<div class="grid" data-list="cdis">${tile("tall", "cheap,protein", "poke", "Tuna poke", "Sam, $7.60")}
<a class="person" data-tags="" data-k="Maya" href="#chat" data-set="c.who=maya;c.read=1"><i>M</i><b>Maya</b><small>Say hello</small></a>
${tile("sq", "cheap,quick", "oats", "Oats", "Nora, 5 min")}${tile("wide", "protein", "tacos", "Beef tacos", "Theo, 742 kcal")}
<a class="topic" data-tags="routine" data-k="Run clubs" href="#clubs"><b>Run<br>clubs</b>${icon("ArrowRight", 24)}</a>
${tile("tall", "routine,quick", "stretch", "Stretching", "Priya, 18 min")}
<a class="person" data-tags="protein" data-k="Theo" href="#profile"><i>T</i><b>Theo</b><small>28 miles</small></a>
${tile("sq", "cheap,quick", "salad", "Salads", "Jon, 10 min")}${tile("sq", "cheap", "pasta", "Pasta", "Maya, carbs")}</div>
<p class="soft nil" data-none="cdis" hidden>Nothing has all of those yet. Take one away.</p><div class="foot"></div>`,
    css: `.grid{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:132px;grid-auto-flow:dense;gap:10px;margin:14px 0 0}.grid>a{position:relative;overflow:hidden;border-radius:20px}.grid img{width:100%;height:100%;object-fit:cover}.tall{grid-row:span 2;background:var(--capsule)}.wide{grid-column:span 2}.sq{background:var(--capsule)}.grid a>span{position:absolute;left:8px;bottom:8px;padding:8px 12px;border-radius:12px;background:var(--background);display:grid;gap:2px}.grid span b{font:600 14px/1.1 var(--text)}.grid span small{font:500 12px/1.1 var(--text);color:var(--text-muted)}
.person{display:flex;flex-direction:column;justify-content:flex-end;padding:14px 16px;background:var(--surface)}.person i{margin-bottom:auto;font:300 48px/1 var(--text)}.person b{font:600 20px/1.2 var(--text)}.person small{font:500 14px/1.2 var(--text);color:var(--text-muted)}
.topic{display:flex;flex-direction:column;justify-content:space-between;padding:16px;background:var(--primary);color:var(--on-primary)!important}.topic b{font:600 28px/1.02 var(--text);letter-spacing:-.03em}.topic svg{margin-left:auto}.nil{margin-top:16px!important;text-align:center}`,
  };

  const meet = (href, day, time, name, place, attrs = "") => `<a href="#${href}" ${attrs}><time><b>${time}</b><small>${day}</small></time><span><strong>${name}</strong><small>${place}</small></span></a>`;
  S.clubs = {
    html: `<div class="top">${back("community")}${ib("club-new", "Plus", "Start a club")}</div><h1 class="t1">Clubs</h1><p class="soft sub">Who is meeting next.</p>
<div class="list">${meet("club", "Sun, AM", "7:30", "Harbor Run Club", "Pier 4 steps")}${meet("community-empty", "Mon, PM", "6:00", "Trail Walkers", "New club, no posts yet")}${meet("community-empty", "Wed, PM", "7:00", "Sunday Prep Cooks", "Online, no posts yet")}
<div data-if="c.made">${meet("community-empty", `<span data-text="c.when"></span>`, "New", `<span data-text="c.club" data-or="New club"></span>`, "You started this club")}</div></div>
<div class="foot"><a class="btn" href="#club-new">Start a club</a></div>`,
    css: `.sub{margin:8px 0 16px!important}.list a{display:grid;grid-template-columns:128px minmax(0,1fr);align-items:center;gap:12px;min-height:clamp(116px,19vh,164px);border-top:3px solid var(--primary)}time b{display:block;font:300 52px/1 var(--text);letter-spacing:-.05em;font-variant-numeric:tabular-nums}time small{font:600 14px/1 var(--text)}strong{display:block;font:600 20px/1.2 var(--text);letter-spacing:-.02em;overflow-wrap:anywhere}.list span small{display:block;margin-top:4px;font:500 14px/1.3 var(--text);color:var(--text-muted)}`,
  };

  S.club = {
    tone: "black",
    html: `<div class="top">${back("community")}${ib("invite", "UserPlus", "Invite a friend")}</div><h1 class="lab">Harbor Run Club</h1>
<p class="day">Sunday</p><p class="time">7:30<small>AM</small></p><p class="place">${icon("MapPin", 20)}Pier 4 steps, easy 4 miles</p>
<div class="go4"><p class="lab">Going</p><p class="t2">Maya, Theo, Nora<span data-if="c.rsvp">, you</span></p></div>
<ul class="lk"><li><a href="#challenge">40 miles in December${icon("ChevronRight", 20)}</a></li><li><a href="#community">Club miles${icon("ChevronRight", 20)}</a></li><li><button data-toggle="c.left" data-toast="Club updated"><span data-if="!c.left">Leave this club</span><span data-if="c.left">Join this club again</span></button></li></ul>
<div class="foot"><div class="cap rs" data-if="!c.left & !c.rsvp"><span>Sun, Dec 27<small>Can you make it?</small></span><button class="go" data-set="c.rsvp=1">Count me in</button></div><div class="cap rs" data-if="!c.left & c.rsvp"><span>You're in<small>Sun, Dec 27</small></span><button class="go calm" data-set="c.rsvp=">Can't go</button></div></div>`,
    css: `.day{font:600 72px/1 var(--text);letter-spacing:-.055em;margin-top:12px!important}.time{font:300 136px/.95 var(--text);letter-spacing:-.06em;margin-left:-6px!important}.time small{font:500 20px/1 var(--text);letter-spacing:0;margin-left:6px;color:var(--on-primary-muted)}.place{display:flex;align-items:center;gap:8px;margin-top:8px!important;font:600 16px/1.3 var(--text)}.go4{margin:28px 0 0;padding:20px 0;border-top:1px solid var(--track);border-bottom:1px solid var(--track)}.go4 .t2{margin-top:6px}.lk a,.lk button{display:flex;width:100%;justify-content:space-between;align-items:center;min-height:56px;border-bottom:1px solid var(--track);font:600 16px/1 var(--text)}.rs{background:var(--track);box-shadow:none}`,
  };

  S["club-new"] = {
    tone: "grey",
    html: `<div class="top">${ib("clubs", "X", "Close", "data-back")}<h1 class="t4">Start a club</h1><span></span></div>
<textarea data-key="c.club" rows="2" maxlength="40" placeholder="Name your club" aria-label="Club name"></textarea>
<p class="lab when">When do you meet?</p><div class="days">${[["Sat", "Saturdays"], ["Sun", "Sundays"], ["Tue", "Tuesdays"], ["Thu", "Thursdays"]].map(([d, l]) => `<button class="chip" data-set="c.when=${d}" data-on="c.when=${d}" aria-label="${l}">${d}</button>`).join("")}</div>
<p class="lab">What is it for?</p><div class="fc">${[["Running", "Footprints"], ["Walking", "Trees"], ["Cooking", "CookingPot"], ["Lifting", "Dumbbell"]].map(([f, i]) => `<button data-set="c.focus=${f}" data-on="c.focus=${f}">${icon(i, 24)}${f}</button>`).join("")}</div>
<div class="foot"><a class="btn" href="#clubs" data-if="c.club" data-set="c.made=1" data-toast="Club started">Start this club</a><button class="btn white wide" data-if="!c.club" data-toast="Give your club a name">Start this club</button></div>`,
    css: `textarea{display:block;width:100%;border:0;background:none;resize:none;padding:8px 0;margin:0 0 12px;font:600 48px/1.05 var(--text);letter-spacing:-.045em;color:inherit}textarea::placeholder{color:var(--text-muted)}.days{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 20px}.fc{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0 0}.fc button{display:flex;flex-direction:column;justify-content:space-between;gap:16px;height:96px;padding:16px;border-radius:20px;background:var(--background);font:600 16px/1 var(--text)}.fc [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.wide{width:calc(100% - 16px)}`,
  };

  S.challenge = {
    html: `<div class="top">${back("community")}<span class="lab">Harbor Run Club</span></div><h1 class="t2">40 miles in December</h1>
<p class="big"><b>27.4</b><span>of 40 miles</span></p><i class="bar"><i></i></i>
<div class="need"><p><b>12.6</b><span>miles to go</span></p><p><b>6</b><span>days left, with today</span></p><p><b>2.1</b><span>miles a day</span></p></div>
<table><caption>Your weeks</caption><tbody>${[["Dec 1 to 6", "5.1"], ["Dec 7 to 13", "7.8"], ["Dec 14 to 20", "8.3"], ["Dec 21 to 26", "6.2"]].map(([w, m]) => `<tr><th>${w}</th><td>${m}</td></tr>`).join("")}</tbody></table>
<a class="rank" href="#community"><span>You are 3rd of 5</span>${icon("ArrowRight", 22)}</a>
<div class="foot">${cap("Start today", "2.1 miles a day keeps pace", "run", "Start a run")}</div>`,
    css: `.big{display:flex;flex-direction:column;margin:20px 0 16px!important}.big b{font:300 clamp(120px,40vw,168px)/.85 var(--text);letter-spacing:-.06em;margin-left:-6px}.big span{font:600 20px/1.2 var(--text);margin-top:12px}.bar{height:20px}.bar i{width:68.5%;background:var(--primary)}
.need{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:20px 0 0}.need p{padding:14px 12px;border-radius:20px;background:var(--surface)}.need b{display:block;font:300 36px/1 var(--text);letter-spacing:-.04em}.need span{display:block;margin-top:6px;font:500 12px/1.3 var(--text);color:var(--text-muted)}
table{width:100%;border-collapse:collapse;margin:24px 0 0}caption{text-align:left;font:600 20px/1.2 var(--text);padding:0 0 8px}th,td{padding:11px 0;border-bottom:1px solid var(--border);text-align:left;font:500 16px/1 var(--text)}td{text-align:right;font:600 20px/1 var(--text);font-variant-numeric:tabular-nums}.rank{display:flex;justify-content:space-between;align-items:center;min-height:56px;margin-bottom:8px;font:600 16px/1 var(--text)}`,
  };

  const pids = Object.keys(posts);
  const sentKey = (id, n) => `c.cs.${id}.${n}`;
  const myReplies = (id, cls) => [1, 2, 3].map((n) => `<div class="${cls}" data-if="${sentKey(id, n)}"><i>Y</i><p><b>You</b><span data-text="c.cm.${id}.${n}"></span></p></div>`).join("");
  S.post = {
    html: `<div class="top">${back("feed")}${ib("report", "Flag", "Report this post", 'data-set="c.sent=;c.reason="')}</div>
${pids.map((id) => { const p = posts[id]; return `<article data-if="c.post=${id}"><div class="pic">${p.pic}</div><p class="by"><b>${p.who}</b> ${p.when}</p><h1 class="t2">${id === "stretch" ? "Priya's stretch" : p.title}</h1><p class="say">${p.text}</p>
${id === "tacos" ? `<div class="food"><p><b>742</b><span>kcal a plate</span></p><p class="soft">Ground beef 200 g, three tortillas, cheddar, sour cream and avocado.</p><a class="btn" href="#recipe-adapt">Make it fit you</a></div>` : `<a class="next" href="#recipe-adapt" data-set="c.post=tacos">${posts.tacos.pic}<span>Theo's tacos<small>Make them fit you</small></span>${icon("ArrowRight", 22)}</a>`}
<div class="acts">${like(id)}${save(id)}<a class="act" href="#comments">${icon("MessageCircle", 22)}Reply</a></div>
<div class="talk">${p.talk.map(([a, q, b, r]) => `<div class="c1"><i>${a[0]}</i><p><b>${a}</b>${q}</p></div><div class="c2"><i>${b[0]}</i><p><b>${b}</b>${r}</p></div>`).join("")}${myReplies(id, "c1")}</div></article>`; }).join("")}
<div class="foot"><a class="write" href="#comments">${icon("PenLine", 20)}Write a reply</a></div>`,
    css: `.pic{margin:0 -16px;height:360px;background:var(--capsule);overflow:hidden}.pic img{width:100%;height:100%;object-fit:cover}.top{margin-bottom:12px!important}.by{margin-top:16px!important;font:500 14px/1 var(--text);color:var(--text-muted)}.by b{color:var(--text-primary)}h1{margin:8px 0 6px!important}.say{color:var(--text-muted)}
.food{margin:16px 0 0;padding:20px;border-radius:32px;background:var(--surface);display:grid;gap:12px}.food b{font:300 64px/1 var(--text);letter-spacing:-.045em;margin-right:8px}.food span{font:600 16px/1 var(--text)}
.acts{display:flex;gap:8px;margin:16px 0}.act{display:flex;align-items:center;justify-content:center;gap:8px;height:44px;padding:0 16px;border-radius:99px;background:var(--surface);font:600 14px/1 var(--text)}.act[aria-pressed=true]{background:var(--primary);color:var(--on-primary)}
.next{display:flex;align-items:center;gap:12px;margin:16px 0 0;padding:10px 16px 10px 10px;border-radius:20px;background:var(--surface);font:600 16px/1.2 var(--text)}.next img{width:56px;height:56px;border-radius:12px;object-fit:cover}.next small{display:block;font:500 14px/1.4 var(--text);color:var(--text-muted)}.next svg{margin-left:auto}
.talk{border-top:1px solid var(--border);padding:8px 0}.c1,.c2{display:flex;gap:12px;padding:10px 0}.c2{margin-left:44px}.talk i{flex:none;display:grid;place-items:center;width:32px;height:32px;border-radius:99px;background:var(--surface);font:600 14px/1 var(--text)}.talk p{min-width:0;overflow-wrap:anywhere;font:400 16px/1.4 var(--text)}.talk b{display:block;font:600 14px/1.3 var(--text)}
.write{display:flex;align-items:center;gap:10px;min-height:56px;margin:0 8px;padding:0 20px;border-radius:99px;background:var(--surface);color:var(--text-muted)!important;font:500 16px/1 var(--text)}`,
  };

  const slot = (n, key, flag) => [!n || n === 1 ? "" : flag(n - 1), `!${flag(n)}`].filter(Boolean).join(" & ");
  S.comments = {
    over: "post",
    html: `<div class="hd"><h1 class="t3">Replies</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
${pids.map((id) => `<div data-if="c.post=${id}"><ul>${posts[id].talk.map(([a, q, b, r], i) => `<li><p class="q"><b>${a}</b>${q}</p><button class="heart" data-toggle="c.cl.${id}.${i}" data-on="c.cl.${id}.${i}=1" aria-label="Like what ${a} said">${icon("Heart", 20)}</button><p class="r"><b>${b}</b>${r}</p></li>`).join("")}
${[1, 2, 3].map((n) => `<li data-if="${sentKey(id, n)}"><p class="q mine"><b>You</b><span data-text="c.cm.${id}.${n}"></span></p></li>`).join("")}</ul>
${[1, 2, 3].map((n) => { const when = slot(n, `c.cm.${id}`, (k) => sentKey(id, k)); return `<div class="say" data-if="${when}"><input class="in" data-key="c.cm.${id}.${n}" placeholder="Reply to ${posts[id].who}" aria-label="Your reply" autocomplete="off"><button class="send" data-if="c.cm.${id}.${n}" data-set="${sentKey(id, n)}=1" aria-label="Post reply">${icon("ArrowUp", 22)}</button><button class="send off" data-if="!c.cm.${id}.${n}" data-toast="Write a reply first" aria-label="Post reply">${icon("ArrowUp", 22)}</button></div>`; }).join("")}
<p class="soft" data-if="${sentKey(id, 3)}">Your replies are posted.</p></div>`).join("")}`,
    css: `.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}li{display:grid;grid-template-columns:minmax(0,1fr) 44px;column-gap:8px;padding:12px 0;border-bottom:1px solid var(--border);overflow-wrap:anywhere}li b{display:block;font:600 14px/1.4 var(--text)}.heart{grid-area:1/2;width:44px;height:44px;display:grid;place-items:center;border-radius:99px}.heart[aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.r{grid-column:1/-1;margin-top:10px!important;padding:10px 14px;border-radius:20px;background:var(--surface)}.mine{grid-column:1/-1}
.say{display:flex;gap:8px;margin-top:16px}.say .in{flex:1;min-width:0;border-radius:99px}.send{flex:none;width:56px;height:56px;border-radius:99px;display:grid;place-items:center;background:var(--primary);color:var(--on-primary)}.send.off{background:var(--surface);color:var(--text-muted)}`,
  };

  S["post-new"] = {
    html: `<div class="top">${ib("feed", "X", "Close", "data-back")}<h1 class="t4">New post</h1><span></span></div>
<div class="frame">${Object.entries(mine).map(([k, v]) => `<div data-if="c.pic=${k}">${v}</div>`).join("")}</div>
<div class="pick">${Object.entries(mine).map(([k, v]) => `<button data-set="c.pic=${k}" data-on="c.pic=${k}" aria-label="${{ oats: "Oats photo", bowl: "Rice bowl photo", pasta: "Pasta photo" }[k]}">${v}</button>`).join("")}<span class="lab">From your photos</span></div>
<textarea class="in" data-key="c.caption" rows="2" maxlength="200" placeholder="Say something about it" aria-label="Caption"></textarea>
<div class="foot">${Object.keys(mine).map((k) => `<a class="btn" href="#feed" data-if="c.caption & c.pic=${k}" data-set="c.posted=1;c.shown=${k}" data-toast="Posted">Post to members</a>`).join("")}<button class="btn soft wide" data-if="!c.caption" data-toast="Write a caption first">Post to members</button></div>`,
    css: `.frame>div{height:340px;border-radius:32px;overflow:hidden;background:var(--capsule)}.frame img{width:100%;height:100%;object-fit:cover}.pick{display:flex;align-items:center;gap:8px;margin:10px 0}.pick button{width:64px;height:64px;border-radius:12px;overflow:hidden;background:var(--capsule);padding:0}.pick img{width:100%;height:100%;object-fit:cover}.pick [aria-pressed=true]{box-shadow:0 0 0 3px var(--background),0 0 0 6px var(--primary)}.pick span{margin-left:8px}.wide{width:calc(100% - 16px)}`,
  };

  const chats = {
    maya: { name: "Maya", time: "8:12 AM", lines: [["them", "Are you in for Sunday?"], ["me", "Thinking about it. How far?"], ["them", "Easy 4 miles, then coffee."]] },
    theo: { name: "Theo", time: "Yesterday", lines: [["them", "Want the taco recipe?"], ["me", "Yes please."], ["them", "It is on my post."]] },
    priya: { name: "Priya", time: "Yesterday", lines: [["me", "That stretch helped."], ["them", "Told you. Do it twice a week."]] },
    sam: { name: "Sam", time: "Tuesday", lines: [["them", "Nice run today."]] },
  };
  const N = [1, 2, 3, 4, 5, 6];
  const ms = (w, n) => `c.ms.${w}.${n}`;
  S.messages = {
    html: `<div class="top">${back("community")}${ib("message-settings", "Settings2", "Who can message you")}</div><h1 class="t1">Messages</h1>
<ul>${Object.entries(chats).map(([w, c]) => `<li><a href="#chat" data-set="c.who=${w}${w === "maya" ? ";c.read=1" : ""}"><b>${c.name}</b><time data-if="!${ms(w, 1)}">${c.time}</time><time data-if="${ms(w, 1)}">Now</time><span data-if="!${ms(w, 1)}">${c.lines.at(-1)[1]}</span>${N.map((n) => `<span data-if="${ms(w, n)}${n < 6 ? ` & !${ms(w, n + 1)}` : ""}">You: <span data-text="c.m.${w}.${n}"></span></span>`).join("")}${w === "maya" ? '<i data-if="!c.read">New</i>' : ""}</a></li>`).join("")}</ul>
<div class="foot"><a class="btn soft" href="#following">Find someone to message</a></div>`,
    css: `ul{margin:20px 0 0!important}li a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;align-items:center;padding:18px 0;border-top:1px solid var(--border)}li b{font:600 32px/1 var(--text);letter-spacing:-.035em}li time{font:500 14px/1 var(--text);color:var(--text-muted)}li a>span{grid-column:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text-muted)}li i{grid-column:2;grid-row:2;padding:4px 10px;border-radius:99px;background:var(--primary);color:var(--on-primary);font:600 12px/1.4 var(--text)}`,
  };

  S.chat = {
    html: `<div class="top">${back("messages")}${Object.entries(chats).map(([w, c]) => `<h1 class="t3" data-if="c.who=${w}">${c.name}</h1>`).join("")}${ib("report", "Flag", "Report this chat", 'data-set="c.sent=;c.reason="')}</div>
${Object.entries(chats).map(([w, c]) => `<div class="thread" data-if="c.who=${w}"><p class="when">${c.time}</p>${c.lines.map(([s, t]) => `<p class="${s}">${t}</p>`).join("")}${N.map((n) => `<p class="me" data-if="${ms(w, n)}" data-text="c.m.${w}.${n}"></p>`).join("")}</div>`).join("")}
<div class="foot">${Object.entries(chats).map(([w, c]) => `<div data-if="c.who=${w}"><p class="wait" data-if="${ms(w, 6)}">Waiting for ${c.name} to reply.</p>${N.map((n) => `<div class="say" data-if="${slot(n, "", (k) => ms(w, k))}"><input class="in" data-key="c.m.${w}.${n}" placeholder="Write to ${c.name}" aria-label="Message" autocomplete="off"><button class="send" data-if="c.m.${w}.${n}" data-set="${ms(w, n)}=1" aria-label="Send message">${icon("ArrowUp", 22)}</button><button class="send off" data-if="!c.m.${w}.${n}" data-toast="Write a message first" aria-label="Send message">${icon("ArrowUp", 22)}</button></div>`).join("")}</div>`).join("")}</div>`,
    css: `.thread{display:flex;flex-direction:column;gap:8px;margin-top:auto!important}.foot{margin-top:0!important}.thread[hidden]{display:none}.thread p{max-width:82%;padding:14px 18px;border-radius:20px;font:500 20px/1.35 var(--text);overflow-wrap:anywhere}.thread .when{align-self:center;padding:0;font:500 14px/1 var(--text);color:var(--text-muted);margin-bottom:8px}.them{align-self:flex-start;background:var(--surface)}.me{align-self:flex-end;background:var(--primary);color:var(--on-primary)}
.wait{text-align:center;padding:16px 0;color:var(--text-muted)}.say{display:flex;gap:8px;margin:0 8px 8px}.say .in{flex:1;min-width:0;border-radius:99px}.send{flex:none;width:56px;height:56px;border-radius:99px;display:grid;place-items:center;background:var(--primary);color:var(--on-primary)}.send.off{background:var(--surface);color:var(--text-muted)}`,
  };

  S["message-settings"] = {
    html: `<div class="top">${back("messages")}</div><h1 class="t1">Who can message you</h1>
<div class="opts">${[["none", "Ban", "No one", "New messages are turned away."], ["mutual", "ArrowLeftRight", "People you both follow", "You follow them and they follow you."], ["members", "Users", "Any member", "Anyone who joined the community."]].map(([k, i, t, d]) => `<button data-set="c.dm=${k}" data-on="c.dm=${k}">${icon(i, 28)}<b>${t}</b><span>${d}</span></button>`).join("")}</div>
<p class="soft">You can report or block anyone, whatever you pick.</p>
<div class="foot"><a class="btn" href="#messages" data-back data-toast="Saved">Keep this choice</a></div>`,
    css: `.opts{display:grid;gap:10px;margin:24px 0 16px}.opts button{display:grid;grid-template-columns:44px minmax(0,1fr);gap:4px 8px;align-content:center;min-height:112px;padding:18px 20px;border-radius:32px;background:var(--surface);text-align:left}.opts svg{grid-row:1/3;align-self:center}.opts b{font:600 20px/1.2 var(--text);letter-spacing:-.02em}.opts span{font:500 14px/1.35 var(--text);color:var(--text-muted)}.opts [aria-pressed=true]{background:var(--primary);color:var(--on-primary)}.opts [aria-pressed=true] span{color:var(--on-primary-muted)}`,
  };

  S.profile = {
    html: `<div class="top">${back("community")}${ib("report", "Flag", "Report Theo", 'data-set="c.sent=;c.reason="')}</div>
<h1>Theo</h1><p class="soft">@theo_cooks, Salt tribe. Tacos and long runs.</p>
<div class="btns"><button class="btn" data-toggle="c.f.theo" data-on="c.f.theo=1"><span data-if="!c.f.theo">Follow</span><span data-if="c.f.theo">Following</span></button><a class="btn soft" href="#chat" data-set="c.who=theo">Send a message</a></div>
<p class="lab m">December so far</p><dl><div><dd>28</dd><dt>miles run</dt></div><div><dd>9</dd><dt>runs</dt></div><div><dd>4</dd><dt>meals shared</dt></div></dl>
<a class="last" href="#post" data-set="c.post=tacos">${posts.tacos.pic}<span>Latest post: beef tacos</span></a><div class="foot"></div>`,
    css: `h1{font:600 96px/.95 var(--text);letter-spacing:-.06em;margin:0 0 8px -4px!important}.btns{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:20px 0 0}.btns .btn{padding:0 12px}.btns [aria-pressed=true]{background:var(--background);color:var(--text-primary)!important;box-shadow:inset 0 0 0 2px var(--primary)}.m{margin:32px 0 4px!important}
dl div{display:flex;align-items:baseline;justify-content:space-between;border-bottom:3px solid var(--primary);padding:6px 0}dd{font:300 88px/1 var(--text);letter-spacing:-.055em;font-variant-numeric:lining-nums tabular-nums}dt{font:600 16px/1.2 var(--text)}
.last{display:grid;grid-template-columns:96px 1fr;align-items:center;gap:16px;margin:24px 0 16px;font:600 16px/1.3 var(--text)}.last img{width:96px;height:96px;border-radius:20px;object-fit:cover}`,
  };

  const flex = [["streak", "Active streak", "12 days"], ["cost", "Average meal cost", "$6.40"], ["weight", "Weight milestone", "5 lb"]];
  S["profile-you"] = {
    tone: "grey",
    html: `<div class="top">${back("community")}${ib("account-profile", "Pencil", "Edit your details")}</div><p class="lab">What members see when they look you up</p>
<div class="view"><i>Y</i><h1 class="t1" data-text="c.name" data-or="You"></h1><p class="soft">@<span data-text="c.handle" data-or="yourname"></span>, <span data-text="c.tribe" data-or="Salt"></span> tribe</p>
<p class="miles"><b>27.4</b> miles in December</p>${flex.map(([k, l, v]) => `<p class="fx" data-if="c.fx.${k}"><span>${l}</span><b>${v}</b></p>`).join("")}</div>
<h2 class="t4">Show more if you want</h2><ul class="sws">${flex.map(([k, l]) => `<li><span>${l}</span><button class="sw" data-toggle="c.fx.${k}" data-on="c.fx.${k}=1" aria-label="Show ${l.toLowerCase()}"></button></li>`).join("")}</ul>
<ul class="lk">${[["saved-posts", "Saved posts"], ["message-settings", "Who can message you"], ["invite", "Invite a friend"], ["community-join", "See what new members see"]].map(([h, t]) => `<li><a href="#${h}">${t}${icon("ChevronRight", 20)}</a></li>`).join("")}</ul>
<button class="btn bad" data-if="!c.ask" data-set="c.ask=1">Leave the community</button>
<div class="sure" data-if="c.ask"><p class="t3">Leave the community?</p><p class="soft">Your posts are hidden. Your meals and plan stay as they are.</p><a class="btn bad" href="#community-join" data-set="c.ask=;c.joined=">Yes, leave</a><button class="btn" data-set="c.ask=">Stay</button></div><div class="foot"></div>`,
    css: `.view{margin:10px 0 28px;padding:24px;border-radius:32px;background:var(--background);box-shadow:0 20px 40px -24px rgb(11 11 12/.3);overflow-wrap:anywhere}.view i{display:grid;place-items:center;width:64px;height:64px;border-radius:99px;background:var(--primary);color:var(--on-primary);font:300 32px/1 var(--text);margin-bottom:12px}.miles{margin-top:20px!important;font:600 16px/1 var(--text)}.miles b{display:block;font:300 72px/1 var(--text);letter-spacing:-.05em}.fx{display:flex;justify-content:space-between;gap:12px;padding:12px 0 0;margin-top:12px!important;border-top:1px solid var(--border)}
.sws li{display:flex;justify-content:space-between;align-items:center;min-height:56px;font:500 16px/1.2 var(--text)}.lk{margin:16px 0 24px!important;padding:4px 20px!important;border-radius:32px;background:var(--background)}.lk a{display:flex;justify-content:space-between;align-items:center;min-height:56px;font:600 16px/1.2 var(--text)}.scr .bad,.bad{background:var(--background)}.sure{display:grid;gap:10px;padding:20px;border-radius:32px;background:var(--background)}.sure .bad{background:var(--surface)}`,
  };

  S["saved-posts"] = {
    html: `<div class="top">${back("discover")}<h1 class="t3">Saved posts</h1><span></span></div>
<div class="g">${["tacos", "stretch", "pasta", "salad", "oats", "poke", "turkey", "stew", "shrimp"].map((id) => `<a href="#post" data-set="c.post=${id}" data-if="c.save.${id}" aria-label="${posts[id].title}, by ${posts[id].who}">${posts[id].pic}</a>`).join("")}</div>
<div class="nil" data-if="${none(pids.map((i) => `c.save.${i}`))}"><p class="t2">Nothing saved yet</p><p class="soft">Tap Save on a post and it lands here.</p><a class="btn" href="#feed">See posts</a></div>
<p class="soft tip">Only you can see this.</p><div class="foot"></div>`,
    css: `.g{display:grid;grid-template-columns:repeat(3,1fr);gap:3px;margin:0 -16px}.g a{aspect-ratio:1;overflow:hidden;background:var(--capsule)}.g a[hidden]{display:none}.g img{width:100%;height:100%;object-fit:cover}.nil{display:grid;gap:10px;margin-top:80px;text-align:center}.nil .btn{margin-top:12px}.tip{margin-top:16px!important;text-align:center;font:500 14px/1.3 var(--text)}`,
  };

  const reasons = ["Harassment", "Unsafe diet advice", "Spam or scam", "Someone under 18", "Something else"];
  S.report = {
    over: "post",
    html: `<div data-if="!c.sent"><div class="hd"><h1 class="t2">Report this</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div><p class="soft">Pick a reason. They will not be told it was you.</p>
<div class="rs">${reasons.map((r) => `<button data-set="c.reason=${r}" data-on="c.reason=${r}">${r}${icon("Check", 20)}</button>`).join("")}</div>
<button class="btn wide" data-if="c.reason" data-set="c.sent=1">Send report</button><button class="btn soft wide" data-if="!c.reason" data-toast="Pick a reason first">Send report</button></div>
<div class="done" data-if="c.sent"><i>${icon("Check", 48)}</i><p class="t2">Report sent</p><p class="soft">We got your report for <b data-text="c.reason"></b>. A person will review it.</p><button class="btn wide" data-close>Close</button></div>`,
    css: `.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}.rs{margin:12px 0 16px}.rs button{display:flex;width:100%;justify-content:space-between;align-items:center;min-height:56px;padding:0 16px;border-radius:20px;font:600 16px/1.2 var(--text)}.rs svg{visibility:hidden}.rs [aria-pressed=true]{background:var(--surface)}.rs [aria-pressed=true] svg{visibility:visible}.wide{width:100%}
.done{display:grid;justify-items:center;gap:12px;text-align:center;padding:12px 0 0}.done i{display:grid;place-items:center;width:96px;height:96px;border-radius:99px;background:var(--ice)}.done .btn{margin-top:16px}`,
  };

  S.invite = {
    over: "community",
    html: `<div class="hd"><h1 class="t3">Invite a friend</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div><p class="soft">Read this aloud. It works once, for 7 days.</p>
<div class="code" data-if="!c.newcode"><p>PIER</p><p>4827</p></div><div class="code" data-if="c.newcode"><p>TIDE</p><p>3065</p></div>
<button class="btn wide" data-toast="Code copied">Copy code</button><button class="link" data-toggle="c.newcode" data-toast="New code ready">Make a new code</button>`,
    css: `.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}.code{margin:16px 0;padding:24px 0;border-radius:32px;background:var(--surface);text-align:center}.code p{font:300 96px/1 var(--text);letter-spacing:.04em;font-variant-numeric:lining-nums tabular-nums}.code p+p{font-weight:600}.wide{width:100%}.link{display:flex;justify-content:center;width:100%;margin-top:4px}`,
  };

  S["community-empty"] = {
    html: `<div class="top">${back("community")}</div><div class="quiet"><h1>Quiet in here</h1><p class="soft">No posts yet. Follow a few people and their posts show up.</p></div>
<ul>${[["maya", "Maya", "Runs"], ["sam", "Sam", "Saves money"], ["jon", "Jon", "Walks daily"]].map(([k, n, d]) => `<li><i>${n[0]}</i><b>${n}</b><small>${d}</small>${follow(k, n)}</li>`).join("")}</ul>
<div class="foot"><a class="btn" href="#post-new" data-set="c.posted=">Share the first post</a><a class="btn soft" href="#following">See who you follow</a></div>`,
    css: `.quiet{flex:1 0 auto!important;display:flex;flex-direction:column;justify-content:center;gap:16px;min-height:240px}h1{font:300 88px/.92 var(--text);letter-spacing:-.06em}ul{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}li{display:flex;flex-direction:column;align-items:center;gap:4px;padding:16px 4px 12px;border-radius:32px;background:var(--surface);text-align:center}li i{font:300 48px/1.1 var(--text)}li b{font:600 16px/1.2 var(--text)}li small{font:500 12px/1.3 var(--text);color:var(--text-muted);margin-bottom:8px}.fw{background:var(--background);padding:0 10px;max-width:100%}.fw[aria-pressed=true]{background:var(--primary);color:var(--on-primary)!important}`,
  };

  const guides = [
    ["food", "Nutrition", "Balanced, filling meals", ["Spread protein across the day.", "Pair fruit, vegetables or grains with a little fat.", "Steady meals beat strict cuts."]],
    ["fuel", "Training", "Food around a run", ["Have a light carb snack 45 to 90 minutes before.", "Eat protein and carbs after.", "Rest days count as training."]],
    ["rest", "Recovery", "Sleep, water and tired days", ["Drink water through the day.", "If you stay tired, ease the workout before you cut food.", "Write down sleep and effort honestly."]],
    ["swap", "Safe changes", "Change a recipe safely", ["Read labels for your allergies.", "Swap one part at a time.", "Keep your portion apart when cooking for others."]],
    ["pantry", "Nutrition", "Cheap protein to keep", ["Keep eggs, yogurt, oats, beans and tofu.", "Cook one grain and one protein twice a week.", "Check the shelf before you shop."]],
  ];
  S["community-learn"] = {
    tone: "ice",
    html: `<div class="top">${back("community-join")}${ib("today", "Utensils", "Open Today")}</div><h1 class="t1">Learn on your own</h1><p class="sub">No profile, nothing shared. Only you know you read these.</p>
<ol>${guides.map(([k, tag, t, tips], i) => `<li><button data-toggle="c.g.${k}" data-on="c.g.${k}=1"><em>${i + 1}</em><span><small>${tag}</small><b>${t}</b></span>${icon("Plus", 22)}</button><ul data-if="c.g.${k}">${tips.map((x) => `<li>${x}</li>`).join("")}</ul></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#train">Open training</a><a class="btn white" href="#community-join">See about joining</a></div>`,
    css: `.sub{margin:10px 0 20px!important}ol{padding:4px 16px!important;border-radius:32px;background:var(--background)}ol>li+li{border-top:1px solid var(--border)}ol button{display:grid;grid-template-columns:36px minmax(0,1fr) 24px;align-items:center;gap:8px;width:100%;min-height:80px;text-align:left}ol em{font:300 40px/1 var(--text)}small{display:block;font:500 12px/1.4 var(--text);color:var(--text-muted)}ol b{font:600 20px/1.2 var(--text);letter-spacing:-.02em}ol [aria-pressed=true] svg{transform:rotate(45deg)}ul{padding:0 0 16px 44px!important}ul li{padding:6px 0;font:400 16px/1.45 var(--text)}`,
  };
  return S;
};
