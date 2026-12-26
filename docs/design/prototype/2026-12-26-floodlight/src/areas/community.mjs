// Community: an opt-in space for adults. Its people, clubs and posts are invented. People are names set in type, never faces.
// Member screens need c.joined and no under-18 birth date. Following, blocking and drafts are all state, so every screen agrees.
export const state = {
  "c.joined": "1", "c.handle": "pier_runner", "c.tribe": "Salt", "c.name": "",
  "c.post": "stretch", "c.who": "maya", "c.rep": "Theo", "c.repk": "theo", "c.dm": "mutual",
  "c.kind": "meal", "c.mealpic": "oats", "c.clippic": "stretch", "c.when": "Sundays", "c.focus": "running",
  "c.f.theo": "1", "c.f.priya": "1", "c.f.nora": "1",
  "c.save.tacos": "1", "c.save.stretch": "1", "c.save.pasta": "1", "c.save.salad": "1",
  "c.save.oats": "1", "c.save.poke": "1", "c.save.turkey": "1", "c.save.stew": "1", "c.save.shrimp": "1",
};

export default ({ icon, photo, cut, clip, ib, nav, stage, fill }) => {
  const S = {};
  const people = { maya: "Maya", theo: "Theo", priya: "Priya", sam: "Sam", nora: "Nora", jon: "Jon" };
  const ks = Object.keys(people);
  const posts = {
    stretch: { k: "priya", pic: () => clip("worlds-greatest-stretch", "A low lunge with one arm reaching up"), title: "18 minutes of stretching", text: "Did this after the long run. My hips feel a lot better.", likes: 14, day: "Today", at: "9:10 AM",
      talk: [["maya", "Saving this for Sunday.", "Do the left side first. Trust me."], ["sam", "How long do you hold it?", "Five slow breaths."]] },
    turkey: { k: "nora", pic: () => photo("turkey", "Sliced turkey with roast vegetables and gravy"), title: "Holiday turkey, round two", text: "Leftovers, and nobody is sorry.", likes: 19, day: "Today", at: "8:05 AM",
      talk: [["sam", "Save me a plate.", "Too late."]] },
    oats: { k: "nora", pic: () => photo("oats-porridge", "A bowl of oats with banana and berries"), title: "Oats before the miles", text: "Banana and berries. Ready in five minutes.", likes: 9, day: "Today", at: "6:55 AM",
      talk: [["theo", "Do you cook them the night before?", "No, just hot water and a lid."]] },
    tacos: { k: "theo", pic: () => photo("tacos-burrito", "Two beef tacos with beans, tomato and white cheese"), title: "Friday beef tacos", text: "Three tortillas and the good cheese. Worth it after 6 miles.", likes: 23, day: "Yesterday", at: "7:40 PM",
      talk: [["nora", "That looks so good.", "Lime at the end is the trick."], ["jon", "What beef did you use?", "90 percent lean, 200 g."]] },
    pasta: { k: "maya", pic: () => photo("pasta", "Tomato pasta with basil and cheese"), title: "Carbs before long run", text: "Tomato, basil, a lot of noodles.", likes: 15, day: "Thu", at: "7:15 PM",
      talk: [["jon", "Saving the sauce.", "Add garlic first."]] },
    stew: { k: "theo", pic: () => photo("soup-stew", "A bowl of beef stew with potatoes and carrots"), title: "Stew for a cold week", text: "One pot, four dinners.", likes: 27, day: "Wed", at: "6:30 PM",
      talk: [["priya", "How long on the stove?", "About 40 minutes."]] },
    salad: { k: "jon", pic: () => photo("salad", "A leaf salad with avocado and tomato"), title: "Green and quick", text: "Ten minutes, one bowl, no stove.", likes: 6, day: "Tue", at: "12:20 PM",
      talk: [["priya", "Add beans and it is a meal.", "Good call."]] },
    poke: { k: "sam", pic: () => photo("sushi-poke", "A tuna poke bowl with avocado, cucumber and carrot"), title: "Poke for $7.60", text: "Canned tuna works here too.", likes: 17, day: "Tue", at: "11:45 AM",
      talk: [["nora", "Where is the rice from?", "Cooked a big pot on Sunday."]] },
    shrimp: { k: "sam", pic: () => photo("shrimp", "Grilled shrimp skewers on rice with lemon"), title: "Skewers on rice", text: "Fast, cheap enough, very good.", likes: 12, day: "Mon", at: "7:05 PM",
      talk: [["maya", "Lemon on top, yes.", "Always."]] },
  };
  const ids = Object.keys(posts);
  const warn = `<p class="warn" data-if="no.beef">You avoid beef. This plate has it.</p><p class="warn" data-if="no.milk & !no.beef">You avoid milk. This plate has it.</p>`;

  // One locked state for every member screen. The join pitch itself lives on #community-join.
  const IN = "c.joined & !bd.minor";
  const shut = `<div class="shut" data-if="!c.joined & !bd.minor"><p class="t1">Members only</p><p class="soft">You have not joined. Nothing from members shows until you do.</p><a class="btn" href="#community-join">See how to join</a></div>
<div class="shut" data-if="bd.minor"><p class="t1">Adults only</p><p class="soft">The community is for people 18 and older. Your plan and guides are still yours.</p><a class="btn" href="#community-learn">Read the guides</a></div>`;
  const gated = (body) => `<div class="m" data-if="${IN}">${body}</div>${shut}`;
  const G = `.m{display:flex;flex-direction:column;flex:1 0 auto}.shut{flex:1 0 auto!important;display:flex;flex-direction:column;justify-content:center;gap:16px;min-height:360px;padding-bottom:24px}.shut .t1{font-size:22cqw;font-stretch:52%;line-height:.86}`;

  const back = (to = "community", i = "ArrowLeft", l = "Back") => ib(to, i, l, "data-back");
  const rep = (k) => `data-set="c.rep=${people[k]};c.repk=${k};c.sent=;c.reason=;c.blk="`;
  const open = (id) => `href="#post" data-set="c.post=${id}"`;
  const follow = (k) => `<button class="chip fw" data-toggle="c.f.${k}" data-on="c.f.${k}=1" aria-label="Follow ${people[k]}"><span data-if="!c.f.${k}">Follow</span><span data-if="c.f.${k}">Following</span></button>`;
  const like = (id) => `<button class="act" data-toggle="c.like.${id}" data-on="c.like.${id}=1" aria-label="Like ${posts[id].title}">${icon("Heart", 22)}<span data-if="!c.like.${id}">${posts[id].likes}</span><span data-if="c.like.${id}">${posts[id].likes + 1}</span></button>`;
  const keep = (id) => `<button class="act" data-toggle="c.save.${id}" data-on="c.save.${id}=1" aria-label="Save ${posts[id].title}">${icon("Bookmark", 22)}<span data-if="!c.save.${id}">Save</span><span data-if="c.save.${id}">Saved</span></button>`;
  const talk = (id) => `<a class="act" href="#post" data-set="c.post=${id}" aria-label="Replies to ${posts[id].title}">${icon("MessageCircle", 22)}<span data-calc="${posts[id].talk.length * 2} + c.cm.${id}.n">${posts[id].talk.length * 2}</span></a>`;
  const A = `.warn{font:600 14px/1.4 var(--text);margin-bottom:8px!important}.acts{display:flex;gap:4px;align-items:center}.act{display:flex;align-items:center;justify-content:center;gap:6px;min-width:44px;min-height:44px;padding:0 10px;border-radius:99px;font:600 14px/1 var(--text)}.act[aria-pressed=true]{background:var(--fg);color:var(--bg)}`;
  const clubRows = [["maya", 31.2], ["theo", 28.0], ["you", 27.4], ["priya", 22.6], ["jon", 19.1]];
  const nameLink = (k) => k === "you" ? `<a href="#profile-you">You</a>` : k === "theo" ? `<a href="#profile">Theo</a>` : k === "maya" ? `<a href="#chat" data-set="c.who=maya;c.read=1">Maya</a>` : k === "priya" ? `<a ${open("stretch")}>Priya</a>` : `<button data-toggle="c.cheer" data-on="c.cheer=1" aria-label="Cheer Jon on">Jon<em data-if="c.cheer">${icon("ThumbsUp", 16)}</em></button>`;

  S.community = {
    lead: "Your December miles filling with orange over a training photo",
    html: `${stage(clip("mountain-climber", "A mountain climber exercise"), "both")}
<div class="top"><h1 class="t3"><a href="#club">Harbor Run Club${icon("ChevronRight", 20)}</a></h1><div class="two" data-if="${IN}">${ib("messages", "MessageCircle", "Messages")}${ib("invite", "UserPlus", "Invite a friend")}</div></div>
${gated(`<nav class="tabs" aria-label="Community">${[["feed", "For you"], ["following", "Following"], ["discover", "Discover"], ["clubs", "Clubs"]].map(([h, t]) => `<a href="#${h}">${t}</a>`).join("")}</nav>
<div class="in-club" data-if="!c.left"><a class="hero" href="#challenge">${fill("27.4", "27.4 / 40 * 100", "n1")}<p>of 40 miles<br>in December</p></a>
<ol class="board">${clubRows.map(([k, m], i) => `<li class="${k}" ${k === "you" ? "" : `data-if="!c.block.${k}"`}><b></b><span>${nameLink(k)}</span><i class="bar"><i class="w" data-bar="${m} / 40 * 100"></i></i><em>${m.toFixed(1)}<small>mi</small></em></li>`).join("")}</ol></div>
<div class="gone" data-if="c.left"><p class="t1">You left the club</p><p class="soft">Your miles no longer show to Harbor Run Club.</p><button class="btn alt" data-set="c.left=">Join the club again</button></div>`)}
<div class="foot"><a class="btn" href="#run" data-if="${IN}">Start a run</a>${nav("community")}</div>`,
    css: `${G}.stage{height:460px;top:44px}.stage img{object-position:50% 62%}.top h1 a{display:flex;align-items:center;gap:4px;min-height:44px}.two{display:flex;gap:8px}
.tabs{display:flex;justify-content:space-between;margin-top:-8px!important}.tabs a{display:flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;font:800 20px/1 var(--display);font-stretch:62%;text-transform:uppercase}
.hero{display:flex;align-items:flex-end;gap:12px;margin-top:clamp(20px,calc(44vh - 230px),180px)}.hero .n1{font-size:40cqw}.hero p{font:600 16px/1.3 var(--text);margin-bottom:4px}
.board{margin:12px 0 0!important;counter-reset:rank}.board li{counter-increment:rank}.board b::before{content:counter(rank)}.board li{display:grid;grid-template-columns:20px 64px minmax(0,1fr) 58px;gap:8px;align-items:center;min-height:48px;border-top:1px solid var(--border)}.board b{font:800 24px/1 var(--display);font-stretch:60%;color:var(--text-muted)}.board span a,.board span button{display:flex;align-items:center;gap:4px;min-height:44px;min-width:44px;font:600 16px/1 var(--text)}.board .bar{height:14px;border-radius:2px}.board .w{background:var(--fat)}.board .you .w{background:var(--primary)}.board .you b,.board .you a{color:var(--fg);font-weight:800}.board em{font:700 24px/1 var(--display);font-stretch:70%;text-align:right;font-style:normal}.board small{font:500 12px/1 var(--text);color:var(--text-muted);margin-left:3px}
.gone{display:grid;gap:14px;margin-top:220px!important}`,
  };

  S["community-join"] = {
    lead: "Who sees what, split into an Only you side and a Members side",
    html: `<div class="top">${back("community", "X", "Close")}<span class="lab">18 and older</span></div><h1>Join the club</h1>
<div class="split"><section><h2>Only you</h2><ul><li>Meals</li><li>Weight</li><li>Targets</li><li>Plan</li></ul></section><section><h2>Members</h2><ul><li>Your handle</li><li>Your posts</li><li>Your replies</li><li>Club miles</li></ul></section></div>
<p class="soft">Nothing is posted for you. You can leave any time, and your plan stays put.</p>
<div class="foot"><a class="btn" href="#community-age" data-if="!bd.minor & !c.joined">Start joining</a><a class="btn" href="#community" data-if="!bd.minor & c.joined">You're in. Open the club</a><a class="btn alt" href="#community-learn">Stay private and learn</a></div>`,
    css: `h1{font:800 26cqw/.82 var(--display);font-stretch:52%;text-transform:uppercase;margin-bottom:24px!important}.split{display:grid;grid-template-columns:1fr 1fr;gap:0;margin-bottom:20px!important}.split section{padding:12px 0;border-top:8px solid var(--border)}.split section+section{border-color:var(--fg);padding-left:16px}.split h2{font:600 14px/1 var(--text);color:var(--text-muted);margin-bottom:10px!important}.split section+section h2{color:var(--fg)}.split li{font:800 28px/1.35 var(--display);font-stretch:58%;text-transform:uppercase;white-space:nowrap}.split section:first-child li{color:var(--text-muted)}`,
  };

  S["community-age"] = {
    lead: "One huge question and your birth date typed in giant numerals",
    html: `<div class="top">${back("community-join")}<span class="lab">1 of 3</span></div><h1>When were you born?</h1>
<div class="dob">${[["m", "Month", "MM", 2], ["d", "Day", "DD", 2], ["y", "Year", "YYYY", 4]].map(([k, l, p, n]) => `<label class="${k}"><input data-key="bd.${k}" inputmode="numeric" maxlength="${n}" placeholder="${p}" autocomplete="off"><span>${l}</span></label>`).join("")}</div>
<p class="soft" data-if="!bd.age & !bd.y">We only use this to check that you are 18 or older.</p>
<p class="age" data-if="bd.adult">You are <b data-text="bd.age"></b></p>
<p class="err" data-if="bd.m & bd.d & bd.y gt 1000 & !bd.age">That date doesn't exist. Try again.</p>
<div class="no" data-if="bd.minor"><p class="t2">This club is for adults</p><p class="soft">You need to be 18 to join. Your plan and guides are all still yours.</p></div>
<div class="foot"><a class="btn" href="#community-setup" data-if="bd.adult">Continue</a><a class="btn" href="#community-learn" data-if="bd.minor">Read the guides</a><button class="btn alt" data-if="!bd.adult & !bd.minor" data-toast="Fill in a real month, day and year">Continue</button></div>`,
    css: `h1{font:800 24cqw/.84 var(--display);font-stretch:50%;text-transform:uppercase}.dob{display:grid;grid-template-columns:1fr 1fr 1.7fr;gap:12px;margin:32px 0 16px!important}.dob label{display:block;min-width:0}.dob input{display:block;width:100%;min-width:0;height:104px;border:0;border-bottom:4px solid var(--border);border-radius:0;background:none;color:inherit;font:800 min(80px,18cqw)/1 var(--display);font-stretch:52%;padding:0;outline:0;caret-color:var(--primary)}.dob input:focus{border-color:var(--fg)}.dob input::placeholder{color:var(--text-muted)}.dob span{display:block;margin-top:8px;font:500 14px/1 var(--text);color:var(--text-muted)}
.age{font:800 40px/1 var(--display);font-stretch:62%;text-transform:uppercase}.err{color:var(--danger);font-weight:600}.no{display:grid;gap:8px}`,
  };

  S["community-setup"] = {
    lead: "A giant at sign waiting for your handle",
    html: `<div class="top">${back("community-age")}<span class="lab">2 of 3</span></div><h1>What's your handle?</h1>
<label class="h"><em>@</em><input data-key="c.handle" maxlength="24" placeholder="yours" autocapitalize="off" autocomplete="off" spellcheck="false" aria-label="Handle"></label>
<p class="soft">Up to 24 characters. Members see it on what you post.</p>
<p class="see" data-if="c.handle">You will show as <b>@<span data-text="c.handle"></span></b></p>
<div class="foot"><a class="btn" href="#community-tribe" data-if="c.handle">Continue</a><button class="btn alt" data-if="!c.handle" data-toast="Type a handle first">Continue</button></div>`,
    css: `h1{font:800 24cqw/.84 var(--display);font-stretch:50%;text-transform:uppercase}.h{display:block;margin:clamp(16px,6vh,56px) 0 12px}.h em{display:block;font:800 56cqw/.7 var(--display);font-stretch:58%;font-style:normal;color:var(--text-muted);height:40cqw;overflow:visible}.h input{display:block;width:100%;min-width:0;height:88px;margin-top:8px;border:0;border-bottom:4px solid var(--fg);background:none;color:inherit;font:800 64px/1 var(--display);font-stretch:58%;outline:0;padding:0;caret-color:var(--primary)}.h input::placeholder{color:var(--text-muted)}.see{margin-top:20px!important;overflow-wrap:anywhere}`,
  };

  S["community-tribe"] = {
    lead: "Sugar or Salt as two words that fill the screen",
    html: `<div class="top">${back("community-setup")}<span class="lab">3 of 3</span></div><h1 class="t2">Which one are you?</h1>
<div class="tr">${[["Sugar", "You lean sweet"], ["Salt", "You lean salty"]].map(([t, l]) => `<button data-set="c.tribe=${t}" data-on="c.tribe=${t}"><b>${t}</b><span>${l}</span></button>`).join("")}</div>
<p class="soft">Just for fun. Change it any time. In the club, be kind and no body shaming.</p>
<div class="foot"><a class="btn" href="#community" data-if="c.tribe & c.handle & bd.adult" data-set="c.joined=1;c.left=" data-toast="You joined the club">Join the club</a><a class="btn alt" href="#community-age" data-if="!bd.adult">Confirm your age first</a><button class="btn alt" data-if="!c.tribe & bd.adult" data-toast="Pick Sugar or Salt">Join the club</button></div>`,
    css: `.tr{margin:12px 0!important}.tr button{display:block;width:100%;text-align:left;padding:14px 0;border-top:8px solid var(--border);color:var(--text-muted)}.tr b{display:block;font:800 48cqw/.78 var(--display);font-stretch:52%;text-transform:uppercase}.tr span{display:block;margin-top:10px;font:600 16px/1 var(--text)}.tr [aria-pressed=true]{color:var(--fg);border-color:var(--fg)}`,
  };

  const mealPics = { oats: ["oats-porridge", "A bowl of oats with banana and berries", "Oats"], rice: ["rice-bowl", "A chicken rice bowl with vegetables", "Rice bowl"], eggs: ["eggs", "An omelet with tomatoes", "Omelet"] };
  const clipPics = { stretch: ["worlds-greatest-stretch", "A low lunge stretch", "Stretch"], squat: ["goblet-squat", "A goblet squat with a dumbbell", "Squat"], plank: ["forearm-plank", "A forearm plank", "Plank"] };
  const mine = [
    ["meal", Object.entries(mealPics).map(([k, [f, a]]) => `<div data-if="c.pubpic.meal=${k}">${photo(f, a)}</div>`).join("")],
    ["move", Object.entries(clipPics).map(([k, [f, a]]) => `<div data-if="c.pubpic.move=${k}">${clip(f, a)}</div>`).join("")],
    ["run", `<p class="fg">6.2<small>mi run</small></p>`],
  ];
  S.feed = {
    lead: "Posts that each take their own shape, starting with a plate and its calories",
    html: `<div class="top">${back()}<h1 class="t3">For you</h1>${ib("post-new", "Plus", "New post")}</div>
${gated(`${mine.map(([k, pic]) => `<article class="own" data-if="c.pub.${k}"><p class="lab">You, just now</p>${pic}<p class="say" data-text="c.pub.${k}"></p><button class="link" data-set="c.pub.${k}=" data-toast="Post taken down">Take it down</button></article>`).join("")}
<article class="plate" data-if="!c.block.theo"><a ${open("tacos")} class="ph">${posts.tacos.pic()}<span><b>742</b>kcal a plate</span></a><p class="by"><a href="#profile">Theo</a> Friday beef tacos</p>${warn}<a class="fit" href="#recipe-adapt" data-set="c.post=tacos">Make it fit you${icon("ArrowRight", 22)}</a><div class="acts">${like("tacos")}${talk("tacos")}${keep("tacos")}<a class="act end" href="#report" ${rep("theo")} aria-label="Report Theo's post">${icon("Ellipsis", 22)}</a></div></article>
<article class="move" data-if="!c.block.priya"><a ${open("stretch")} class="ph" aria-label="${posts.stretch.title}">${posts.stretch.pic()}</a><div><p class="by">Priya</p><p class="min">18<small>min</small></p><p class="say">Stretching after the long run</p>${like("stretch")}${keep("stretch")}</div></article>
<article class="words" data-if="!c.block.nora"><a ${open("oats")}><p class="q">Banana and berries. Ready in five minutes.</p><span class="band">${posts.oats.pic()}</span></a><div class="acts"><p class="by">Nora, 6:55 AM</p>${like("oats")}${keep("oats")}</div></article>
<article class="miles" data-if="!c.block.maya"><p class="by">Maya, this month</p><a href="#challenge" class="fg">31.2<small>mi</small></a><p class="say">First in Harbor Run Club.</p></article>
<article class="side" data-if="!c.block.sam"><a ${open("poke")}><span class="ph">${posts.poke.pic()}</span><p><b>$7.60</b>Sam's tuna poke</p></a><div class="acts">${like("poke")}${keep("poke")}</div></article>
<div class="end"><p class="t2">You are all caught up</p><a class="btn alt" href="#discover">Find more people</a></div>`)}`,
    css: `${G}${A}article{margin-bottom:40px!important}.by{font:600 14px/1.4 var(--text);color:var(--text-muted)}.say{font:500 16px/1.4 var(--text);overflow-wrap:anywhere}
.plate .ph{display:block;position:relative;margin:0 -16px;height:440px}.plate .ph img{width:100%;height:100%;object-fit:cover}.plate .ph span{position:absolute;left:0;right:0;bottom:0;padding:64px 16px 4px;background:linear-gradient(transparent,var(--background));font:600 16px/1 var(--text);display:flex;gap:10px;align-items:flex-end}.plate .ph b{font:800 40cqw/.76 var(--display);font-stretch:50%}.plate .by{margin-top:12px!important}.plate .by a{display:inline-flex;align-items:center;min-height:44px;color:var(--fg);text-decoration:underline;text-underline-offset:4px;min-width:44px}.fit{display:flex;justify-content:space-between;align-items:center;min-height:56px;font:800 28px/1 var(--display);font-stretch:60%;text-transform:uppercase;border-block:1px solid var(--border);margin-bottom:6px}.end{margin-left:auto}
.move{display:grid;grid-template-columns:52% 1fr;gap:12px;margin-inline:-16px 0!important}.move .ph{height:360px;overflow:hidden;border-radius:0 var(--r-lg) var(--r-lg) 0}.move .ph img{width:100%;height:100%;object-fit:cover}.move>div{display:flex;flex-direction:column;align-items:flex-start;min-width:0}.min{font:800 36cqw/.78 var(--display);font-stretch:50%}.min small{display:block;font:600 16px/1 var(--text);margin-top:8px}.move .say{margin:auto 0 8px!important}
.words .q{font:800 17cqw/.88 var(--display);font-stretch:58%;text-transform:uppercase}.words .band{display:block;height:120px;margin:16px -16px 8px;overflow:hidden}.words .band img{width:100%;height:100%;object-fit:cover}.words .acts .by{margin-right:auto!important}
.miles{border-block:8px solid var(--fg);padding:14px 0}.miles .fg{display:block;font:800 46cqw/.8 var(--display);font-stretch:50%;margin:8px 0}.fg small{font:600 16px/1 var(--text);margin-left:8px}
.side a{display:grid;grid-template-columns:148px 1fr;gap:16px;align-items:center}.side .ph{height:148px;border-radius:999px;overflow:hidden}.side .ph img{width:100%;height:100%;object-fit:cover}.side b{display:block;font:800 56px/.9 var(--display);font-stretch:55%}.side p{font:500 16px/1.4 var(--text)}
.own div{height:280px;border-radius:var(--r-lg);overflow:hidden;margin:8px 0 10px!important}.own div[hidden]{display:none}.own img{width:100%;height:100%;object-fit:cover}.own .fg{font:800 40cqw/.8 var(--display);font-stretch:50%;margin:10px 0!important}.end{display:grid;gap:14px;padding:0 0 32px}article.plate .end{margin-left:auto!important;display:flex;padding:0 10px}`,
  };

  const when = ["stretch", "turkey", "oats", "tacos", "pasta", "stew", "salad", "poke", "shrimp"];
  const nobody = ks.map((k) => `!c.f.${k}`).join(" & ");
  S.following = {
    lead: "A timeline of big clock times from the people you follow",
    html: `<div class="top">${back()}<h1 class="t3">Following</h1>${ib("discover", "Search", "Find people")}</div>
${gated(`<div class="strip">${ks.map((k) => `<button class="chip" data-if="c.f.${k}" data-set="c.f.${k}=" aria-label="Unfollow ${people[k]}" data-toast="Unfollowed ${people[k]}">${people[k]}${icon("X", 16)}</button>`).join("")}</div>
<ol>${when.map((id) => { const p = posts[id]; return `<li data-if="c.f.${p.k} & !c.block.${p.k}"><a ${open(id)}><time><b>${p.at.split(" ")[0]}<small>${p.at.split(" ")[1]}</small></b><span>${p.day}</span></time><p><strong>${people[p.k]}</strong>${p.title}</p>${p.pic()}</a></li>`; }).join("")}</ol>
<div class="none" data-if="${nobody}"><p class="t1">You follow nobody yet</p><a class="btn" href="#community-empty">Find people to follow</a></div>`)}`,
    css: `${G}.strip{margin-bottom:8px!important}ol a{display:block;padding:18px 0 0;border-top:1px solid var(--border);margin-top:18px}time{display:flex;align-items:flex-end;justify-content:space-between}time b{font:800 26cqw/.8 var(--display);font-stretch:50%}time small{font:600 16px/1 var(--text);margin-left:6px}time span{font:500 14px/1 var(--text);color:var(--text-muted)}ol p{margin:12px 0!important;font:500 16px/1.3 var(--text)}ol strong{display:block;font:800 28px/1.1 var(--display);font-stretch:62%;text-transform:uppercase}ol img{width:100%;height:104px;object-fit:cover;border-radius:var(--r-md)}ol li:first-child img{height:200px}.none{display:grid;gap:16px;margin-top:80px!important}`,
  };

  const tile = (cls, tags, id, label) => `<a class="${cls}" data-tags="${tags}" data-k="${label}" data-if="!c.block.${posts[id].k}" ${open(id)}>${posts[id].pic()}<span><b>${label}</b>${people[posts[id].k]}</span></a>`;
  S.discover = {
    lead: "A wall of food and movement photos, edge to edge",
    html: `<div class="top">${back()}<h1 class="t3">Discover</h1>${ib("saved-posts", "Bookmark", "Saved posts")}</div>
${gated(`<div class="strip">${[["cheap", "Under $8"], ["protein", "High protein"], ["quick", "Quick"], ["routine", "Moves"]].map(([t, l]) => `<button class="chip" data-tag="cdis:${t}" aria-pressed="false">${l}</button>`).join("")}</div>
<div class="wall" data-list="cdis">${tile("big", "cheap,protein", "poke", "$7.60")}${tile("tall", "routine,quick", "stretch", "18 min")}${tile("sq", "cheap,quick", "oats", "5 min")}${tile("sq", "protein", "tacos", "742 kcal")}${tile("wide", "cheap,quick", "salad", "10 min")}${tile("tall", "cheap", "stew", "4 dinners")}${tile("sq", "cheap", "pasta", "Carbs")}${tile("sq", "protein,quick", "shrimp", "Skewers")}${tile("sq", "protein", "turkey", "Leftovers")}</div>
<p class="soft nil" data-none="cdis" hidden>No post has all of those. Take one away.</p>
<a class="more" href="#clubs">Run clubs${icon("ArrowRight", 28)}</a>`)}`,
    css: `${G}.wall{display:grid;grid-template-columns:repeat(3,1fr);grid-auto-rows:30cqw;grid-auto-flow:dense;gap:2px;margin:16px -16px 0!important}.wall a{position:relative;overflow:hidden}.wall img{width:100%;height:100%;object-fit:cover}.big{grid-column:span 2;grid-row:span 2}.tall{grid-row:span 2}.wide{grid-column:span 2}.wall span{position:absolute;left:0;right:0;bottom:0;padding:28px 8px 6px;background:linear-gradient(transparent,var(--background));font:500 12px/1.2 var(--text)}.wall b{display:block;font:800 24px/1 var(--display);font-stretch:62%;text-transform:uppercase}.big b{font-size:64px;font-stretch:52%}.nil{margin-top:16px!important}.more{display:flex;justify-content:space-between;align-items:center;min-height:80px;margin-bottom:24px;font:800 48px/1 var(--display);font-stretch:55%;text-transform:uppercase}`,
  };

  S.clubs = {
    lead: "Club names as giant words stacked down the screen",
    html: `<div class="top">${back()}${ib("club-new", "Plus", "Start a club")}</div><h1 class="sr">Clubs</h1>
${gated(`<a class="c1" href="#club"><b>Harbor<br>Run</b><span><em data-if="!c.left">You're in</em><em data-if="c.left">You left</em>Sundays, 7:30 AM, Pier 4 steps</span></a>
<div class="c2"><b>Trail<br>Walkers</b><p>Mondays, 6:00 PM<button class="chip" data-toggle="c.join.trail" data-on="c.join.trail=1" aria-label="Join Trail Walkers"><span data-if="!c.join.trail">Join</span><span data-if="c.join.trail">Joined</span></button></p></div>
<div class="c3"><b>Sunday Prep</b><p>Cooks online, Wednesdays, 7:00 PM<button class="chip" data-toggle="c.join.prep" data-on="c.join.prep=1" aria-label="Join Sunday Prep"><span data-if="!c.join.prep">Join</span><span data-if="c.join.prep">Joined</span></button></p></div>
<ul class="made" data-each="c.clubs"><template><li><b>{0}</b><p>Yours. {1}, for {2}.<button class="chip" data-drop="c.clubs|{i}" data-toast="Club closed">Close it</button></p></li></template></ul>`)}
<div class="foot" data-if="${IN}"><a class="btn" href="#club-new">Start a club</a></div>`,
    css: `${G}.c1{display:block;margin-bottom:24px}.c1 b{display:block;font:800 45cqw/.8 var(--display);font-stretch:50%;text-transform:uppercase}.c1 span{display:block;margin-top:14px;font:500 14px/1.4 var(--text);color:var(--text-muted)}.c1 em{display:inline-block;margin-right:10px;font:700 14px/1 var(--text);color:var(--fg);border-bottom:3px solid var(--primary);padding-bottom:3px}
.c2,.c3,.made li{border-top:1px solid var(--border);padding:16px 0}.c2 b{display:block;font:800 27cqw/.82 var(--display);font-stretch:52%;text-transform:uppercase;color:var(--text-muted)}.c3 b,.made b{display:block;font:800 17cqw/.9 var(--display);font-stretch:55%;text-transform:uppercase;color:var(--text-muted);overflow-wrap:anywhere}.made b{color:var(--fg)}.c2 p,.c3 p,.made p{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:8px!important;font:500 14px/1.35 var(--text);color:var(--text-muted)}.chip[aria-pressed=true]{background:var(--fg)}`,
  };

  S.club = {
    lead: "The next run as a huge start time",
    html: `<div class="top">${back()}${ib("invite", "UserPlus", "Invite a friend")}</div>
${gated(`<h1>Harbor Run Club</h1><p class="day">Sunday, Dec 27</p><p class="time">7:30<small>AM</small></p><p class="place">${icon("MapPin", 20)}Pier 4 steps, an easy 4 miles</p>
<p class="who" data-if="!c.left"><span data-if="!c.block.maya">Maya</span> <span data-if="!c.block.theo">Theo</span> <span data-if="!c.block.priya">Priya</span> <span data-if="c.rsvp">You</span></p><p class="lab" data-if="!c.left">are going</p>
<a class="go" href="#challenge">40 miles in December${icon("ArrowRight", 22)}</a>
<button class="link lv" data-if="!c.left" data-set="c.left=1;c.rsvp=" data-toast="You left the club">Leave this club</button>`)}
<div class="foot" data-if="${IN}"><button class="btn" data-if="!c.left & !c.rsvp" data-set="c.rsvp=1">Count me in</button><button class="btn done" data-if="!c.left & c.rsvp" data-set="c.rsvp=">${icon("Check", 20)}You're in. Tap to drop out</button><button class="btn" data-if="c.left" data-set="c.left=" data-toast="Welcome back">Join this club again</button></div>`,
    css: `${G}h1{font:800 22cqw/.82 var(--display);font-stretch:52%;text-transform:uppercase}.day{margin-top:32px!important;font:600 20px/1 var(--text)}.time{font:800 58cqw/.82 var(--display);font-stretch:50%;margin:8px 0 12px!important}.time small{font:600 20px/1 var(--text);margin-left:8px}.place{display:flex;align-items:center;gap:8px;font:600 16px/1.3 var(--text)}.who{display:flex;flex-wrap:wrap;column-gap:16px;margin-top:32px!important;padding-top:16px;border-top:1px solid var(--border);font:800 48px/1 var(--display);font-stretch:55%;text-transform:uppercase}.go{display:flex;justify-content:space-between;align-items:center;min-height:72px;margin-top:24px;border-block:1px solid var(--border);font:800 28px/1 var(--display);font-stretch:62%;text-transform:uppercase}.lv{align-self:flex-start;margin:12px 0}`,
  };

  S["club-new"] = {
    lead: "A sentence with gaps that becomes your club",
    html: `<div class="top">${back("clubs", "X", "Close")}<span class="lab">New club</span></div><h1 class="sr">Start a club</h1>
${gated(`<p class="s">Meet the</p><input data-key="c.club" maxlength="28" placeholder="name it" aria-label="Club name" autocomplete="off">
<p class="s">We go out on</p><div class="pick">${["Saturdays", "Sundays", "Tuesdays", "Thursdays"].map((d) => `<button data-set="c.when=${d}" data-on="c.when=${d}">${d}</button>`).join("")}</div>
<p class="s">for</p><div class="pick">${["running", "walking", "cooking", "lifting"].map((d) => `<button data-set="c.focus=${d}" data-on="c.focus=${d}">${d}</button>`).join("")}</div>`)}
<div class="foot" data-if="${IN}"><a class="btn" href="#clubs" data-back data-if="c.club" data-set="c.clubs^=$c.club|$c.when|$c.focus;c.club=" data-toast="Club started">Start this club</a><button class="btn alt" data-if="!c.club" data-toast="Give your club a name">Start this club</button></div>`,
    css: `${G}.s{font:800 17cqw/.9 var(--display);font-stretch:55%;text-transform:uppercase;margin-top:24px!important}input{width:100%;min-width:0;height:80px;border:0;border-bottom:4px solid var(--fg);background:none;color:inherit;outline:0;font:800 56px/1 var(--display);font-stretch:58%;text-transform:uppercase;caret-color:var(--primary);padding:0}input::placeholder{color:var(--text-muted)}.pick{display:flex;flex-wrap:wrap;gap:0 20px;margin-top:8px!important}.pick button{min-height:52px;font:800 36px/1 var(--display);font-stretch:58%;text-transform:uppercase;color:var(--text-muted);border-bottom:4px solid transparent}.pick [aria-pressed=true]{color:var(--fg);border-color:var(--fg)}`,
  };

  const weeks = [["Dec 1 to 6", 5.1], ["Dec 7 to 13", 7.8], ["Dec 14 to 20", 8.3], ["Dec 21 to 26", 6.2]];
  S.challenge = {
    lead: "Four thick weekly bars with the miles inside them",
    html: `<div class="top">${back()}<span class="lab">Harbor Run Club</span></div>
${gated(`<h1 class="t1">40 miles in December</h1>
<ol>${weeks.map(([w, m]) => `<li><span>${w}</span><i data-bar="${m} / 8.3 * 100"><b>${m.toFixed(1)}</b></i></li>`).join("")}</ol>
<p class="sum"><b>12.6</b><span>miles to go in 6 days, today counted. About 2.1 a day. You have 27.4.</span></p>`)}
<div class="foot" data-if="${IN}"><a class="btn" href="#run" data-if="!c.left">Start a run</a><button class="btn" data-if="c.left" data-set="c.left=">Join the club again</button></div>`,
    css: `${G}ol{margin:28px 0!important}li{margin-bottom:12px!important}li span{display:block;font:500 14px/1 var(--text);color:var(--text-muted);margin-bottom:6px}li>i{display:flex;align-items:center;justify-content:flex-end;width:var(--v);height:64px;background:var(--border);border-radius:var(--r-sm);padding-right:10px}li:last-child>i{background:var(--fg);color:var(--on-light)}li b{font:800 48px/1 var(--display);font-stretch:52%}.sum{display:flex;gap:16px;align-items:flex-end;margin-bottom:24px!important}.sum b{font:800 30cqw/.8 var(--display);font-stretch:50%}.sum span{font:500 14px/1.45 var(--text);color:var(--text-muted)}`,
  };

  const gone = (k) => `<div class="blk" data-if="c.block.${k}"><p class="t2">You blocked ${people[k]}</p><p class="soft">Their posts and messages are hidden.</p><button class="btn alt" data-set="c.block.${k}=" data-toast="Unblocked">Unblock ${people[k]}</button></div>`;
  const B = `.blk{display:grid;gap:12px;margin-top:96px!important}`;
  S.post = {
    lead: "The post's photo with its title set large across the bottom",
    html: `<h1 class="sr">Post</h1>${ids.map((id) => `<div class="stage down" data-if="c.post=${id} & ${IN} & !c.block.${posts[id].k}">${posts[id].pic()}</div>`).join("")}<div class="top">${back("feed")}</div>
${gated(ids.map((id) => { const p = posts[id]; return `<div class="p" data-if="c.post=${id}">${gone(p.k)}<article data-if="!c.block.${p.k}"><p class="by">${people[p.k]}, ${p.day}, ${p.at}</p><h2>${id === "stretch" ? "Priya's stretch" : p.title}</h2><p class="say">${p.text}</p>${id === "tacos" ? warn : ""}
${id === "tacos" ? `<a class="fit" href="#recipe-adapt"><b>742</b><span>kcal a plate<br>Make it fit you</span>${icon("ArrowRight", 24)}</a>` : ""}
<div class="acts">${like(id)}${keep(id)}<a class="act end" href="#report" ${rep(p.k)} aria-label="Report this post">${icon("Flag", 20)}</a></div>
${p.talk.map(([k, q, r]) => `<div data-if="!c.block.${k}"><p class="q"><b>${people[k]}</b>${q}</p><p class="r"><b>${people[p.k]}</b>${r}</p></div>`).join("")}
<ul data-each="c.cm.${id}"><template><li class="q"><b>You</b>{0}</li></template></ul></article></div>`; }).join(""))}
<div class="foot" data-if="${IN}"><a class="btn" href="#comments">Write a reply</a></div>`,
    css: `${G}${A}${B}.stage{height:440px}.stage img{object-position:50% 45%}article{padding-top:232px!important}.by{font:600 14px/1.3 var(--text)}h2{font:800 17cqw/.86 var(--display);font-stretch:55%;text-transform:uppercase;margin:8px 0 12px!important}.say{color:var(--text-muted)}.acts{margin:12px 0!important}.acts .end{margin-left:auto}.fit{display:flex;align-items:center;gap:12px;margin-top:16px;padding:12px 0;border-block:1px solid var(--border);font:600 14px/1.4 var(--text)}.fit b{font:800 56px/1 var(--display);font-stretch:52%}.fit svg{margin-left:auto}
.q,.r{font:500 20px/1.3 var(--text);padding:14px 0 0;overflow-wrap:anywhere}.r{padding-left:32px;color:var(--text-muted)}.q b,.r b{display:block;font:700 14px/1.6 var(--text);color:var(--fg)}ul{margin-bottom:12px!important}`,
  };

  S.comments = {
    over: "post", lead: "Replies set large as quotes, with a reply box",
    html: `<div class="hd"><h1 class="t3">Replies</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
${gated(ids.map((id) => { const p = posts[id]; return `<div data-if="c.post=${id} & !c.block.${p.k}">${p.talk.map(([k, q, a], i) => `<div class="one" data-if="!c.block.${k}"><p><b>${people[k]}</b>${q}<span><b>${people[p.k]}</b>${a}</span></p><button class="heart" data-toggle="c.cl.${id}.${i}" data-on="c.cl.${id}.${i}=1" aria-label="Like what ${people[k]} said">${icon("Heart", 20)}</button></div>`).join("")}
<ul data-each="c.cm.${id}"><template><li><b>You</b>{0}</li></template></ul>
<div class="say"><input class="in" data-key="c.d.r.${id}" maxlength="200" placeholder="Reply to ${people[p.k]}" aria-label="Your reply" autocomplete="off"><button class="send" data-if="c.d.r.${id}" data-set="c.cm.${id}^=$c.d.r.${id};c.d.r.${id}=" aria-label="Post reply">${icon("ArrowUp", 22)}</button><button class="send off" data-if="!c.d.r.${id}" data-toast="Write a reply first" aria-label="Post reply">${icon("ArrowUp", 22)}</button></div></div>`; }).join(""))}`,
    css: `${G}.shut{min-height:0}.hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}.one{display:flex;gap:8px;align-items:flex-start;padding:14px 0}.one p{flex:1;min-width:0}.one span{display:block;margin-top:8px;padding-left:24px;font:500 16px/1.35 var(--text)}.one p,li{font:800 28px/1.05 var(--display);font-stretch:68%;overflow-wrap:anywhere}b{display:block;font:600 14px/1.6 var(--text);color:var(--text-muted)}.heart{width:44px;height:44px;display:grid;place-items:center;border-radius:99px}.heart[aria-pressed=true]{background:var(--fg);color:var(--bg)}li{padding:14px 0}.say{display:flex;gap:8px;margin-top:8px}.say .in{flex:1;min-width:0;border-radius:99px}.send{flex:none;width:56px;height:56px;border-radius:99px;display:grid;place-items:center;background:var(--primary);color:var(--on-primary)}.send.off{background:var(--raised);color:var(--text-muted)}`,
  };

  const kinds = [["meal", "Meal", "c.mealpic", mealPics, photo], ["move", "Move", "c.clippic", clipPics, clip], ["run", "Run"]];
  S["post-new"] = {
    lead: "Meal, Move or Run as three big words, each keeping its own draft",
    html: `<div class="top">${back("feed", "X", "Close")}<span class="lab">New post</span></div><h1 class="sr">New post</h1>
${gated(`<div class="kinds">${kinds.map(([k, l]) => `<button data-set="c.kind=${k}" data-on="c.kind=${k}">${l}</button>`).join("")}</div>
${kinds.map(([k, l, key, pics, make]) => `<div data-if="c.kind=${k}">${pics ? `<div class="frame">${Object.entries(pics).map(([p, [f, a]]) => `<div data-if="${key}=${p}">${make(f, a)}</div>`).join("")}</div>
<div class="pick">${Object.entries(pics).map(([p, [, , n]]) => `<button class="chip" data-set="${key}=${p}" data-on="${key}=${p}">${n}</button>`).join("")}</div>` : `<p class="fg">6.2<small>mi</small></p><dl><div><dt>Who gets it</dt><dd>All members</dd></div><div><dt>Shared</dt><dd>Distance, date</dd></div><div><dt>Kept private</dt><dd>Route, pace, heart rate</dd></div></dl>`}
<textarea class="in" data-key="c.d.${k}" rows="2" maxlength="200" placeholder="Say something about this ${l.toLowerCase()}" aria-label="${l} caption"></textarea></div>`).join("")}`)}
<div class="foot" data-if="${IN}">${kinds.map(([k, , key]) => `<a class="btn" href="#feed" data-back data-if="c.kind=${k} & c.d.${k}" data-set="c.pub.${k}=$c.d.${k};${key ? `c.pubpic.${k}=$${key};` : ""}c.d.${k}=" data-toast="Posted to members">Post to members</a><button class="btn alt" data-if="c.kind=${k} & !c.d.${k}" data-toast="Write a few words first">Post to members</button>`).join("")}</div>`,
    css: `${G}.kinds{display:flex;gap:24px;margin-bottom:16px!important}.kinds button{min-width:44px;min-height:56px;font:800 56px/1 var(--display);font-stretch:52%;text-transform:uppercase;color:var(--text-muted)}.kinds [aria-pressed=true]{color:var(--fg);box-shadow:inset 0 -6px 0 var(--fg)}.frame>div{height:clamp(180px,38vh,360px);border-radius:var(--r-lg);overflow:hidden}.frame img{width:100%;height:100%;object-fit:cover;object-position:50% 55%}.pick{display:flex;gap:8px;margin:12px 0!important}
.fg{font:800 60cqw/.8 var(--display);font-stretch:50%}.fg small{font:600 16px/1 var(--text);margin-left:8px}dl{margin:16px 0!important}dl div{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid var(--border);font:500 14px/1.4 var(--text)}dt{color:var(--text-muted)}dd{text-align:right;font-weight:600}textarea{margin-bottom:12px}`,
  };

  const chats = {
    maya: { time: "8:12 AM", lines: [["them", "Are you in for Sunday?"], ["me", "Thinking about it. How far?"], ["them", "Easy 4 miles, then coffee."]] },
    theo: { time: "Yesterday", lines: [["them", "Want the taco recipe?"], ["me", "Yes please."], ["them", "It is on my post."]] },
    priya: { time: "Yesterday", lines: [["me", "That stretch helped."], ["them", "Told you. Do it twice a week."]] },
    sam: { time: "Tuesday", lines: [["them", "Nice run today."]] },
  };
  S.messages = {
    lead: "The newest message as a giant quote with the sender's name",
    html: `<div class="top">${back()}${ib("message-settings", "Settings2", "Who can message you")}</div><h1 class="sr">Messages</h1>
${gated(`<a class="new" href="#chat" data-set="c.who=maya;c.read=1" data-if="!c.block.maya"><span data-if="!c.read">New from</span><span data-if="c.read">From</span><b>Maya</b><p data-if="!c.last.maya">Easy 4 miles, then coffee.</p><p data-if="c.last.maya">You: <span data-text="c.last.maya"></span></p></a>
<ul>${Object.entries(chats).slice(1).map(([w, c]) => `<li data-if="!c.block.${w}"><a href="#chat" data-set="c.who=${w}"><b>${people[w]}</b><time data-if="!c.last.${w}">${c.time}</time><time data-if="c.last.${w}">Now</time><span data-if="!c.last.${w}">${c.lines.at(-1)[1]}</span><span data-if="c.last.${w}">You: <span data-text="c.last.${w}"></span></span></a></li>`).join("")}</ul>
<p class="soft off" data-if="c.dm=none">You have turned new messages off.</p>`)}
<div class="foot" data-if="${IN}"><a class="btn" href="#following">Find someone to message</a></div>`,
    css: `${G}.new{display:block;padding:8px 0 28px;border-bottom:8px solid var(--fg)}.new>span{font:600 14px/1 var(--text);color:var(--text-muted)}.new b{display:block;font:800 46cqw/.82 var(--display);font-stretch:50%;text-transform:uppercase;margin:6px 0 14px}.new p{font:600 28px/1.2 var(--text);overflow-wrap:anywhere}li a{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 12px;align-items:baseline;padding:18px 0;border-bottom:1px solid var(--border)}li b{font:800 40px/1 var(--display);font-stretch:55%;text-transform:uppercase}li time{font:500 14px/1 var(--text);color:var(--text-muted)}li a>span{grid-column:1/-1;min-width:0;overflow-wrap:anywhere;color:var(--text-muted)}.off{margin-top:16px!important}`,
  };

  const whos = Object.keys(chats);
  S.chat = {
    lead: "A message thread in large type, your replies set to the right",
    html: `<div class="top">${back("messages")}${whos.map((w) => `<h1 data-if="c.who=${w}">${people[w]}</h1>`).join("")}<div data-if="${IN}">${whos.map((w) => `<a class="ib" href="#report" ${rep(w)} data-if="c.who=${w}" aria-label="Report or block ${people[w]}">${icon("Flag", 20)}</a>`).join("")}</div></div>
${gated(whos.map((w) => `<div class="th" data-if="c.who=${w}">${gone(w)}<div class="lines" data-if="!c.block.${w}"><p class="when">${chats[w].time}</p>${chats[w].lines.map(([s, t]) => `<p class="${s}">${t}</p>`).join("")}<div data-each="c.ms.${w}"><template><p class="me">{0}</p></template></div></div></div>`).join(""))}
<div class="foot" data-if="${IN}">${whos.map((w) => `<div class="say" data-if="c.who=${w} & !c.block.${w}"><input class="in" data-key="c.d.m.${w}" maxlength="200" placeholder="Write to ${people[w]}" aria-label="Message" autocomplete="off"><button class="send" data-if="c.d.m.${w}" data-set="c.ms.${w}^=$c.d.m.${w};c.last.${w}=$c.d.m.${w};c.d.m.${w}=" aria-label="Send message">${icon("ArrowUp", 22)}</button><button class="send off" data-if="!c.d.m.${w}" data-toast="Write a message first" aria-label="Send message">${icon("ArrowUp", 22)}</button></div>`).join("")}</div>`,
    css: `${G}${B}.top h1{margin-right:auto!important;font:800 56px/1 var(--display);font-stretch:52%;text-transform:uppercase}.th{display:flex;flex-direction:column;margin-top:auto}.th[hidden]{display:none}.lines p{overflow-wrap:anywhere;margin-bottom:14px!important}.when{font:500 14px/1 var(--text);color:var(--text-muted);text-align:center}.them{font:600 32px/1.12 var(--text);letter-spacing:-.01em;max-width:92%}.me{margin-left:auto!important;width:fit-content;max-width:84%;padding:12px 18px;border-radius:var(--r-lg);background:var(--raised);font:500 20px/1.35 var(--text)}.say{display:flex;gap:8px}.say .in{flex:1;min-width:0;border-radius:99px}.send{flex:none;width:56px;height:56px;border-radius:99px;display:grid;place-items:center;background:var(--primary);color:var(--on-primary)}.send.off{background:var(--raised);color:var(--text-muted)}`,
  };

  S["message-settings"] = {
    lead: "Three tall answers to who can message you",
    html: `<div class="top">${back("messages")}</div><h1 class="t2">Who can message you?</h1>
${gated(`<div class="opts">${[["none", "No one", "New messages are turned away."], ["mutual", "Friends", "People you follow who follow you too."], ["members", "Members", "Anyone who joined the community."]].map(([k, t, d]) => `<button data-set="c.dm=${k}" data-on="c.dm=${k}"><b>${t}</b><span>${d}</span></button>`).join("")}</div>
<p class="soft">Your pick saves right away. You can report or block anyone from their chat, post or profile.</p>
<h2 class="lab bl">Blocked</h2><p class="soft" data-if="${ks.map((k) => `!c.block.${k}`).join(" & ")}">Nobody is blocked.</p>
<ul>${ks.map((k) => `<li data-if="c.block.${k}"><span>${people[k]}</span><button class="chip" data-set="c.block.${k}=" data-toast="Unblocked">Unblock</button></li>`).join("")}</ul>`)}`,
    css: `${G}.opts{margin:20px 0!important}.opts button{display:block;width:100%;text-align:left;padding:14px 0;border-top:1px solid var(--border);color:var(--text-muted)}.opts b{display:block;font:800 27cqw/.82 var(--display);font-stretch:52%;text-transform:uppercase}.opts span{display:block;margin-top:8px;font:500 14px/1.3 var(--text)}.opts [aria-pressed=true]{color:var(--fg);border-top:8px solid var(--fg)}.bl{margin-top:28px!important}ul{padding-bottom:32px!important}li{display:flex;justify-content:space-between;align-items:center;min-height:56px;font:600 16px/1 var(--text)}`,
  };

  S.profile = {
    lead: "Theo's name as a giant word over Theo's latest plate",
    html: `<h1 class="sr">Theo</h1><div class="stage down" data-if="${IN} & !c.block.theo">${posts.tacos.pic()}</div><div class="top">${back()}<div data-if="${IN}">${`<a class="ib" href="#report" ${rep("theo")} aria-label="Report or block Theo">${icon("Flag", 20)}</a>`}</div></div>
${gated(`${gone("theo")}<div class="who" data-if="!c.block.theo"><p class="name">Theo</p><p class="soft">@theo_cooks, Salt. Tacos and long runs.</p>
<dl><div><dd>28.0</dd><dt>miles in Dec</dt></div><div><dd>9</dd><dt>runs</dt></div><div><dd>4</dd><dt>meals shared</dt></div></dl>
<a class="btn alt" href="#chat" data-set="c.who=theo">Send a message</a>
<a class="last" ${open("tacos")}>Latest: Friday beef tacos${icon("ArrowRight", 22)}</a></div>`)}
<div class="foot" data-if="${IN} & !c.block.theo"><button class="btn" data-toggle="c.f.theo" data-on="c.f.theo=1"><span data-if="!c.f.theo">Follow Theo</span><span data-if="c.f.theo">${icon("Check", 20)} Following Theo</span></button></div>`,
    css: `${G}${B}.stage{height:420px}.who{padding-top:196px}.name{font:800 58cqw/.78 var(--display);font-stretch:50%;text-transform:uppercase;margin-bottom:12px!important}dl{display:flex;justify-content:space-between;gap:8px;margin:24px 0!important;padding:16px 0;border-block:1px solid var(--border)}dd{font:800 64px/.9 var(--display);font-stretch:52%}dt{font:500 14px/1.3 var(--text);color:var(--text-muted);margin-top:6px}.last{display:flex;justify-content:space-between;align-items:center;min-height:56px;margin:8px 0;font:600 16px/1.3 var(--text)}.foot span{display:inline-flex;gap:8px;align-items:center}.foot span[hidden]{display:none}.foot [aria-pressed=true]{background:var(--fg);color:var(--bg)!important}`,
  };

  const extras = [["streak", "Streak", "12 days"], ["cost", "Average meal cost", "$6.40"], ["weight", "Weight milestone", "5 lb"]];
  S["profile-you"] = {
    lead: "Your public handle as a poster, exactly as members see it",
    html: `<div class="top">${back()}<button class="chip" data-toggle="c.edit" data-if="${IN}">${icon("Pencil", 18)}<span data-if="!c.edit">Edit profile</span><span data-if="c.edit">Done editing</span></button></div><h1 class="lab">What members see of you</h1>
${gated(`<p class="hd">@<span data-text="c.handle" data-or="yourname"></span></p><p class="nm"><span data-text="c.name" data-or="No name added"></span>, <span data-text="c.tribe"></span></p>
<div class="ed" data-if="c.edit"><label><span class="lab">Handle</span><input class="in" data-key="c.handle" maxlength="24" autocomplete="off"></label><label><span class="lab">Name, if you like</span><input class="in" data-key="c.name" maxlength="30" placeholder="First name is enough" autocomplete="off"></label>
<div class="tr">${["Sugar", "Salt"].map((t) => `<button class="chip" data-set="c.tribe=${t}" data-on="c.tribe=${t}">${t}</button>`).join("")}</div></div>
<div class="pub"><p><b>27.4</b>miles in December</p>${extras.map(([k, l, v]) => `<p data-if="c.fx.${k}"><b>${v}</b>${l.toLowerCase()}</p>`).join("")}</div>
<h2 class="lab">Show more if you want</h2><ul>${extras.map(([k, l]) => `<li><span>${l}</span><button class="sw" role="switch" data-toggle="c.fx.${k}" data-on="c.fx.${k}=1" aria-label="Show ${l.toLowerCase()}"></button></li>`).join("")}</ul>
<nav aria-label="Your community">${[["saved-posts", "Saved posts"], ["message-settings", "Messages and blocks"], ["invite", "Invite a friend"], ["coach-corner", "Coaching"], ["activity-share", "Share an activity"]].map(([h, t]) => `<a href="#${h}">${t}</a>`).join("")}</nav>
<button class="link bad" data-if="!c.ask" data-set="c.ask=1">Leave the community</button>
<div class="sure" data-if="c.ask"><p class="t2">Leave the community?</p><p class="soft">Members stop seeing you and your posts. Your meals and plan stay.</p><a class="btn bad" href="#community" data-set="c.ask=;c.joined=;c.pub.meal=;c.pub.move=;c.pub.run=" data-toast="You left the community">Yes, leave</a><button class="btn alt" data-set="c.ask=">Stay</button></div>`)}`,
    css: `${G}.hd{font:800 19cqw/.9 var(--display);font-stretch:52%;text-transform:uppercase;margin-top:12px!important;overflow-wrap:anywhere}.nm{margin-top:8px!important;color:var(--text-muted)}.ed{display:grid;gap:12px;margin-top:20px!important}.ed label{display:grid;gap:6px}.tr{display:flex;gap:8px}.pub{display:flex;flex-wrap:wrap;gap:16px 24px;margin:24px 0!important;padding:20px 0;border-block:8px solid var(--fg)}.pub p{font:500 14px/1.3 var(--text)}.pub b{display:block;font:800 80px/.9 var(--display);font-stretch:52%}
ul{margin:4px 0 24px!important}li{display:flex;justify-content:space-between;align-items:center;min-height:52px;font:500 16px/1.2 var(--text)}nav{display:grid;margin-bottom:16px}nav a{display:flex;align-items:center;min-height:48px;font:800 28px/1 var(--display);font-stretch:60%;text-transform:uppercase}.link.bad{align-self:flex-start;color:var(--danger);margin-bottom:32px}.sure{display:grid;gap:12px;padding-bottom:32px}`,
  };

  S["saved-posts"] = {
    lead: "How many posts you saved, huge, over a tight grid of them",
    html: `<div class="top">${back("discover")}<span class="lab">Only you see this</span></div>
${gated(`<div class="head"><b data-calc="${ids.map((i) => `c.save.${i}`).join(" + ")}">9</b><h1>saved posts</h1></div>
<div class="g">${ids.map((id) => `<a ${open(id)} data-if="c.save.${id} & !c.block.${posts[id].k}" aria-label="${posts[id].title}, by ${people[posts[id].k]}">${posts[id].pic()}</a>`).join("")}</div>
<div class="nil" data-if="${ids.map((i) => `!c.save.${i}`).join(" & ")}"><p class="soft">Tap Save on a post and it lands here.</p><a class="btn" href="#feed">See posts</a></div>`)}`,
    css: `${G}.head{display:flex;align-items:flex-end;gap:12px;margin-bottom:20px!important}.head b{font:800 52cqw/.76 var(--display);font-stretch:50%}h1{font:800 36px/.95 var(--display);font-stretch:62%;text-transform:uppercase;width:min-content}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin:0 -16px 24px!important}.g a{aspect-ratio:3/4;overflow:hidden}.g img{width:100%;height:100%;object-fit:cover}.nil{display:grid;gap:16px}`,
  };

  const reasons = ["Harassment", "Unsafe diet advice", "Spam or scam", "Someone under 18", "Something else"];
  S.report = {
    over: "post", lead: "Reasons as tall capital words to pick from",
    html: `<div data-if="!c.sent & !c.blk"><div class="hd"><h1 class="t3">Report <span data-text="c.rep"></span></h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div><p class="soft">They are not told it was you.</p>
<div class="rs">${reasons.map((r) => `<button data-set="c.reason=${r}" data-on="c.reason=${r}">${r}</button>`).join("")}</div>
<button class="btn" data-if="c.reason" data-set="c.sent=1">Send report</button><button class="btn alt" data-if="!c.reason" data-toast="Pick a reason first">Send report</button><button class="btn quiet bd" data-set="c.blk=1">Block <span data-text="c.rep"></span></button></div>
<div class="done" data-if="c.sent & !c.blk"><h1 class="t1">Report sent</h1><p class="soft">For <b data-text="c.reason"></b>. A person will look at it.</p><button class="btn alt" data-set="c.blk=1">Block <span data-text="c.rep"></span> too</button><button class="btn" data-close>Close</button></div>
<div class="done" data-if="c.blk"><h1 class="t1">Block <span data-text="c.rep"></span>?</h1><p class="soft">Their posts and messages are hidden, and you stop following them.</p>${ks.map((k) => `<button class="btn" data-close data-if="c.repk=${k}" data-set="c.block.${k}=1;c.f.${k}=;c.blk=" data-toast="Blocked ${people[k]}">Yes, block</button>`).join("")}<button class="btn alt" data-set="c.blk=">Keep them</button></div>`,
    css: `.hd{display:flex;justify-content:space-between;align-items:center}.rs{margin:12px 0 16px}.rs button{display:block;width:100%;text-align:left;min-height:52px;font:800 36px/1 var(--display);font-stretch:58%;text-transform:uppercase;color:var(--text-muted)}.rs [aria-pressed=true]{color:var(--fg);box-shadow:inset 0 -4px 0 var(--fg)}.bd{color:var(--danger)!important;margin-top:4px}.done{display:grid;gap:14px}`,
  };

  S.invite = {
    over: "community", lead: "A one-time invite code in giant letters",
    html: `<div class="hd"><h1 class="t3">Invite a friend</h1><button class="ib" data-close aria-label="Close">${icon("X", 22)}</button></div>
${gated(`<div class="code" data-if="!c.newcode"><p>PIER</p><p>4827</p></div><div class="code" data-if="c.newcode"><p>TIDE</p><p>3065</p></div>
<p class="soft">Read it to a friend who is 18 or older. It works once, for 7 days.</p>
<button class="btn" data-close>Done</button><button class="link" data-toggle="c.newcode" data-toast="New code. The old one is off">Make a new code</button>`)}`,
    css: `${G}.shut{min-height:0}.hd{display:flex;justify-content:space-between;align-items:center}.code{margin:16px 0!important}.code p{font:800 54cqw/.8 var(--display);font-stretch:50%;margin-bottom:8px!important}.code p+p{color:var(--text-muted)}.btn{margin-top:20px}.link{justify-content:center;margin-top:4px}`,
  };

  S["community-empty"] = {
    lead: "Quiet in here, as words as tall as a hand",
    html: `<div class="top">${back()}</div>
${gated(`<h1>Quiet<br>in here</h1><p class="soft">Follow people and their posts show up in Following.</p>
<ul>${ks.map((k) => `<li data-if="!c.block.${k}"><b>${people[k]}</b>${follow(k)}</li>`).join("")}</ul>`)}
<div class="foot" data-if="${IN}"><a class="btn alt" href="#following" data-back>Open Following</a><a class="btn" href="#post-new">Share a post</a></div>`,
    css: `${G}h1{font:800 34cqw/.82 var(--display);font-stretch:50%;text-transform:uppercase;margin-bottom:16px!important}ul{margin:20px 0!important}li{display:flex;justify-content:space-between;align-items:center;min-height:60px;border-top:1px solid var(--border)}li b{font:800 36px/1 var(--display);font-stretch:60%;text-transform:uppercase}.fw[aria-pressed=true]{background:var(--fg)}`,
  };

  const guides = [
    ["food", "chicken-breast-roasted", "Balanced meals", ["Spread protein across the day.", "Pair fruit, vegetables or grains with a little fat.", "Steady meals beat strict cuts."]],
    ["fuel", "banana", "Food around a run", ["Have a light carb snack 45 to 90 minutes before.", "Eat protein and carbs after.", "Rest days count as training."]],
    ["rest", "oatmeal-cooked", "Tired days", ["Drink water through the day.", "If you stay tired, ease the workout before you cut food.", "Write down sleep and effort honestly."]],
    ["swap", "broccoli-cooked", "Safe recipe swaps", ["Read labels for your allergies.", "Swap one part at a time.", "Keep your portion apart when cooking for others."]],
    ["shelf", "egg-whole-large", "Cheap protein", ["Keep eggs, yogurt, oats, beans and tofu.", "Cook one grain and one protein twice a week.", "Check the shelf before you shop."]],
  ];
  S["community-learn"] = {
    lead: "Five guides, each a big cut-out food beside its name",
    html: `<div class="top">${back("community-join")}${ib("today", "Utensils", "Open Today")}</div><h1 class="t1">Learn on your own</h1><p class="soft">No profile. Nothing shared.</p>
<ol>${guides.map(([k, f, t, tips]) => `<li><button data-toggle="c.g.${k}" data-on="c.g.${k}=1">${cut(f, "", "cutout")}<b>${t}</b>${icon("Plus", 24)}</button><ul data-if="c.g.${k}">${tips.map((x) => `<li>${x}</li>`).join("")}</ul></li>`).join("")}</ol>
<div class="foot"><a class="btn" href="#train">Open training</a><a class="btn quiet" href="#community-join">See about joining</a></div>`,
    css: `ol{margin:12px 0 0!important}ol button{display:grid;grid-template-columns:112px minmax(0,1fr) 24px;gap:12px;align-items:center;width:100%;min-height:104px;text-align:left}ol>li:nth-child(even) button{grid-template-columns:minmax(0,1fr) 112px 24px}ol>li:nth-child(even) img{order:2}ol>li:nth-child(even) b{order:1}ol>li:nth-child(even) svg{order:3}ol button img{width:112px;height:88px}ol b{font:800 36px/.95 var(--display);font-stretch:58%;text-transform:uppercase}ol [aria-pressed=true] svg{transform:rotate(45deg)}ul{padding:0 0 16px!important}ul li{padding:8px 0;border-top:1px solid var(--border)}`,
  };
  return S;
};
