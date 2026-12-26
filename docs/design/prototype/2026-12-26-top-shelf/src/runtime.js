// Plain links move between screens (#id). State lives in S; the data- attributes are listed in README.md.
(() => {
  const { screens, assets, dishes, instead, blocks, slots, cart, start } = window.PROTO, $ = (q, r = document) => [...r.querySelectorAll(q)];
  let S = { ...start }, trail = [], pos = {}, tick, ask, rows, clocks = {}, ruled = "";
  const phone = document.querySelector("#phone"), scrim = document.querySelector("#scrim"), toastEl = document.querySelector("#toast");
  const el = (id) => phone.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  function derive() {
    const D = { ...S }, eaten = { kcal: 0, p: 0, c: 0, f: 0 }, plan = { kcal: 0, p: 0, c: 0, f: 0 }; let n = 0, next = null;
    const add = (t, d) => { for (const k in t) t[k] += d[k]; };
    // Food rules: every key in `blocks` that is on takes its foods out. A blocked dish gives way to the first allowed one.
    const on = Object.entries(blocks).filter(([k]) => S[k]), no = new Set(on.flatMap(([, b]) => b.tags)); for (const t of no) D[`no.${t}`] = "1";
    const ok = (id) => !dishes[id].has.some((t) => no.has(t)), used = new Set(); for (const id in dishes) if (ok(id)) D[`ok.${id}`] = "1";
    const pick = (id, slot) => { const kind = instead[slot] ?? instead[slot.replace(/\d$/, "")] ?? instead.main, x = ok(id) ? id : kind.find((i) => ok(i) && !used.has(i)) ?? kind.find(ok); used.add(x); return x; };
    D.rules = on.map(([, b]) => b.label).join(", "); D.rulesCount = on.length || ""; D.blocked = [...no].sort().join();
    const rest = S.daytype === "rest", target = Object.fromEntries([["kcal", 200], ["p", 0], ["c", 39], ["f", 5]].map(([m, less]) => [m, +S[`goal.${m}`] - (rest ? less : 0)]));
    for (const [k, label, time] of slots) {
      const z = +(S[`size.${k}`] || 1), id = S[`ate.${k}`] ? S[k] : pick(S[k], k), o = dishes[id], d = z === 1 ? o : { ...o, kcal: o.kcal * z, p: Math.round(o.p * z), c: Math.round(o.c * z), f: Math.round(o.f * z) }; D[k] = id; D[`${k}.name`] = d.name; D[`${k}.trim`] = fmt(o.kcal * 0.75); D[`${k}.kcal`] = fmt(d.kcal); D[`${k}.time`] = S[`time.${k}`] || time; for (const m of ["p", "c", "f"]) D[`${k}.${m}`] = d[m];
      if (S[`skip.${k}`]) continue; D.meals = (D.meals || 0) + 1; add(plan, d); if (S[`ate.${k}`]) { add(eaten, d); n++; } else next ??= [k, label, D[`${k}.time`], d];
    }
    for (const x of (S.extra || "").split(",").filter(Boolean)) { const [id, k = 1] = x.split("*"), d = dishes[id]; if (d) { const part = Object.fromEntries(["kcal", "p", "c", "f"].map((m) => [m, d[m] * k])); add(eaten, part); add(plan, part); } }
    for (const m of ["kcal", "p", "c", "f"]) { const x = +S[`more.${m}`] || 0; eaten[m] += x; plan[m] += x; }
    for (const m of ["kcal", "p", "c", "f"]) { const left = target[m] - eaten[m]; D[`${m}Target`] = fmt(target[m]); D[`${m}Eaten`] = fmt(eaten[m]); D[`${m}Left`] = fmt(Math.max(0, left)); D[`${m}Over`] = left < 0 ? fmt(-left) : ""; D[`${m}Pct`] = Math.min(100, eaten[m] / target[m] * 100); D[`${m}LeftPct`] = Math.max(0, left / target[m] * 100); D[`${m}Plan`] = fmt(plan[m]); }
    D["rest.kcal"] = fmt(S["goal.kcal"] - 200); D.mealsEaten = n; D.allEaten = next ? "" : "1"; D.nextSlot = next ? next[0] : ""; D.next = next ? next[0] : "dinner"; D.nextLabel = next ? next[1] : "All done"; D.nextLower = next ? next[1].toLowerCase() : ""; D.nextTime = next ? next[2] : ""; D.nextName = next ? next[3].name : ""; D.nextKcal = next ? fmt(next[3].kcal) : ""; D.nextDish = D[next ? next[0] : "dinner"]; D.nextNumber = Math.min(n + 1, slots.length);
    D.nextShort = D.nextLower.split(" ").pop(); D.view = S.view || (next ? next[0] : "dinner"); D.v = D[D.view]; D["v.label"] = slots.find((x) => x[0] === D.view)[1]; D["v.lower"] = D["v.label"].toLowerCase(); D["v.short"] = D["v.lower"].split(" ").pop(); D["v.note"] = S[`note.${D.view}`] || ""; for (const m of ["name", "kcal", "time", "p", "c", "f"]) D[`v.${m}`] = D[`${D.view}.${m}`];
    const got = cart.filter(([k]) => S[`got.${k}`]); D.shopGot = got.length; D.shopTotal = cart.length; D.shopLeft = cart.length - got.length; D.shopPct = got.length / cart.length * 100; D.shopSpent = got.reduce((a, c) => a + c[3], 0).toFixed(2); D.shopTrip = cart.reduce((a, c) => a + c[3], 0).toFixed(2);
    for (const day of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]) {
      let sum = 0; const swapped = []; used.clear();
      for (const [k, label] of slots) { const key = k === "dinner" ? `w.${day}` : `w.${day}.${k}`, id = pick(S[key], k), kcal = dishes[id].kcal * (S[`${key}.size`] || 1); sum += kcal; D[key] = id; D[`${key}.name`] = dishes[id].name; D[`${key}.kcal`] = fmt(kcal); if (k !== "dinner" && S[key] !== start[key]) swapped.push(`${label}: ${dishes[id].name}`); }
      D[`w.${day}.total`] = fmt(sum); D[`w.${day}.totalPct`] = Math.min(100, sum / 24); D[`w.${day}.note`] = swapped.join(", ");
    }
    D["w.Sat.total"] = D.kcalPlan; D["w.Sat.totalPct"] = Math.min(100, plan.kcal / 24);
    // Rows of a list the person builds: each shown row adds to sum.<list>.
    rows ??= $("[data-row]", phone).map((e) => ({ v: e.dataset.row.split("|"), when: e.dataset.if, times: e.dataset.times }));
    const sums = {}; for (const { v: [list, ...v], when, times } of rows) { const t = sums[list] ??= [0, 0, 0, 0, 0]; if (when && !test(when, D)) continue; const [k, base] = (times || "").split("/"), z = k ? (S[k] || base) / base : 1; v.forEach((x, i) => { t[i] += x * z; }); t[4]++; }
    for (const [l, t] of Object.entries(sums)) ["kcal", "p", "c", "f", "n"].forEach((m, i) => { D[`sum.${l}.${m}`] = m === "n" ? t[i] || "" : fmt(t[i]); });
    D.planned = Object.keys(S).filter((k) => k.startsWith("plan.") && S[k]).length || ""; D.waterPct = Math.min(100, +S.water / 8 * 100); D.waterLeft = Math.max(0, 8 - S.water);
    return D;
  }
  const test = (e, D) => e.replaceAll("@", D.view).split("&").every((x) => { x = x.trim(); let m; if ((m = x.match(/^(!?)([^=]+?)~(.*)$/))) { const t = String(D[m[2]] ?? "").toLowerCase(); return m[3].split("|").some((w) => t.includes(w)) !== !!m[1]; } if ((m = x.match(/^(.+?)(!=|=)(.*)$/))) return (String(D[m[1]] ?? "") === m[3]) === (m[2] === "="); return x[0] === "!" ? !D[x.slice(1)] : !!D[x]; });
  const src = (r) => $("img[data-a]:not([src]),video[data-a]:not([src])", r).forEach((i) => { i.src = assets[i.dataset.a]; });
  function paint(root = phone) {
    const D = derive(); if (D.blocked !== ruled) { ruled = D.blocked; for (const l of new Set($("[data-list]").map((e) => e.dataset.list))) sift(l); }
    for (const e of $("[data-if]", root)) e.hidden = !test(e.dataset.if, D);
    for (const e of $("[data-on]", root)) { const on = test(e.dataset.on, D); if (e.getAttribute("role") === "switch") e.setAttribute("aria-checked", on); else if (e.tagName === "BUTTON") e.setAttribute("aria-pressed", on); else e.toggleAttribute("data-lit", on); }
    for (const e of $("[data-key]", root)) { const k = e.dataset.key.replace("@", D.view); if (e !== document.activeElement && k in S) e.value = S[k]; else if (e !== document.activeElement && e.dataset.key.includes("@")) e.value = ""; }
    for (const e of $("[data-delta]", root)) { const n = Math.round(dishes[e.dataset.delta].kcal - String(D["v.kcal"]).replace(",", "")); e.textContent = n === 0 ? "Same calories" : `${Math.abs(n)} kcal ${n > 0 ? "more" : "less"}`; }
    for (const e of $("[data-text]", root)) { const raw = String((e.dataset.or && !D[e.dataset.text] ? e.dataset.or : D[e.dataset.text]) ?? ""), v = "n" in e.dataset && /^\d{4,}$/.test(raw) ? fmt(raw) : raw; if (e.textContent !== v) e.textContent = v; }
    for (const e of $("[data-amt]", root)) { const [k, base] = e.dataset.per.replace("@", D.view).split("/"), v = e.dataset.amt * (S[k] || base) / base; e.textContent = Math.round(v); }
    for (const e of $("[data-bar]", root)) e.style.setProperty("--v", `${D[e.dataset.bar] || 0}%`);
    for (const e of $("[data-href]", root)) e.setAttribute("href", `#${D[e.dataset.href]}`);
    for (const e of $("[data-vis]", root)) { const id = D[e.dataset.vis]; if (e.dataset.now === id) continue; e.dataset.now = id; const d = dishes[id]; e.className = `vis${d.photo ? "" : ` cuts k${d.cuts.length}`}`; e.innerHTML = (d.photo ? [`meal-art/${d.photo}.webp`] : d.cuts.map((c) => `food-art/${c}.webp`)).map((a, i) => `<img data-a="${a}" alt="${i ? "" : d.name}">`).join(""); if (e.closest(".scr:not([hidden])")) src(e); }
  }
  const put = (text) => { for (const part of text.replaceAll("@", derive().view).split(";")) { const m = part.match(/^\s*([^=+~]+?)\s*([+~]?=)(.*)$/); if (!m) continue; if (m[2] === "~=" && S[`ate.${m[1].split(".").pop()}`]) continue; if (m[3][0] === "$") { m[3] = String(derive()[m[3].slice(1).trim()] ?? ""); if (!m[3]) continue; } S[m[1]] = m[2] === "+=" ? [S[m[1]], m[3]].filter(Boolean).join(",") : m[3].trim(); } };
  function act(e) {
    const d = e.dataset; if (d.set) put(d.set); if (d.toggle) { const [k, v = "1"] = d.toggle.replace("@", derive().view).split("="); S[k] = S[k] ? "" : v; }
    if (d.step) { const by = +(d.by || 1), v = +(S[d.step] ?? d.from ?? 0) + by; S[d.step] = String(Math.round(Math.min(+(d.max ?? 1e9), Math.max(+(d.min ?? 0), v)) * 100) / 100); }
    if (d.food) { const [name, ...n] = d.food.split("|"), [k, per, or] = (d.times || "").split("/"), z = k ? (S[k] || or) / per : 1; ["kcal", "p", "c", "f"].forEach((m, i) => { S[`more.${m}`] = String((+S[`more.${m}`] || 0) + n[i] * z); }); S["l.what"] = name; S["l.kcal"] = fmt(n[0] * z); S["l.added"] = "1"; }
    if (d.type) { const v = S[d.type] || ""; S[d.type] = d.ch === "back" ? v.slice(0, -1) : (v + d.ch).slice(0, +(d.len || 5)); }
    if (d.plan) { const day = S.pday || "Sun", slot = S.pslot || "dinner"; S[`plan.${d.plan}`] = "1"; const key = day === "Sat" ? slot : slot === "dinner" ? `w.${day}` : `w.${day}.${slot}`; S[key] = d.plan; S[day === "Sat" ? `size.${slot}` : `${key}.size`] = String((S[`por.${d.plan}`] || 100) / 100); if (day === "Sat") S[`skip.${slot}`] = ""; }
    // A cooked recipe settles the matching planned meal. With no such meal left today it goes in as an extra.
    if (d.cooked) { const [id, k] = d.cooked.split("*"), D = derive(), slot = slots.map((x) => x[0]).find((x) => D[x] === id && !S[`ate.${x}`] && !S[`skip.${x}`]); if (slot) { S[`ate.${slot}`] = "1"; S[`size.${slot}`] = k; } else S.extra = [S.extra, d.cooked].filter(Boolean).join(","); }
    if (d.logsum) { const D = derive(); for (const m of ["kcal", "p", "c", "f"]) S[`more.${m}`] = String((+S[`more.${m}`] || 0) + +D[`sum.${d.logsum}.${m}`].replace(",", "")); S["l.kcal"] = D[`sum.${d.logsum}.kcal`]; S["l.added"] = "1"; }
    if (d.unclock) { delete clocks[d.unclock]; delete S[`clock.${d.unclock}`]; }
    if (d.fit) { const [id, kcal] = d.fit.split("|"), D = derive(); S[`por.${id}`] = String(Math.max(25, Math.min(300, Math.round(String(D["dinner.kcal"]).replace(",", "") / kcal * 4) * 25))); }
    if (d.q !== undefined) ask = d.q;
    if (d.eat) { S[`ate.${d.eat === "next" ? derive().next : d.eat === "view" ? derive().view : d.eat}`] = "1"; }
    if (d.toast) toast(d.toast); paint();
  }
  function toast(t) { toastEl.textContent = t; toastEl.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => toastEl.classList.remove("on"), 2400); }
  const still = matchMedia("(prefers-reduced-motion:reduce)").matches;
  function show(id, back) {
    if (!el(id)) id = el("not-found") ? "not-found" : phone.querySelector(".scr").dataset.id; const e = el(id), sheet = e.classList.contains("sheet"), old = $(".scr:not([hidden])", phone);
    for (const o of old) pos[o.dataset.id] = o.scrollTop;
    const base = sheet ? (old.find((o) => !o.classList.contains("sheet")) || el(e.dataset.over)) : null, fresh = !old.includes(e);
    for (const o of $(".scr", phone)) { const on = o === e || o === base; o.hidden = !on; o.inert = o === base; }
    scrim.hidden = !sheet; src(e); if (base) src(base); paint(); e.scrollTop = back ? pos[id] || 0 : 0; for (const w of $(".wheel", e)) { const on = w.querySelector("[aria-pressed=true]"); if (on) w.scrollTop = on.offsetTop - w.offsetTop - (w.clientHeight - on.clientHeight) / 2; }
    if (fresh && !still && !document.documentElement.dataset.still) e.animate(sheet ? [{ transform: "translateY(100%)" }, { transform: "none" }] : [{ opacity: 0, transform: `translateX(${back ? -16 : 16}px)` }, { opacity: 1, transform: "none" }], { duration: sheet ? 340 : 220, easing: "cubic-bezier(.2,.8,.2,1)" });
    const h = e.querySelector("h1,h2"); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
    const s = screens[e.dataset.s]; document.title = `${s.title}, JADOS prototype`;
    for (const a of $("#index a[data-s]")) { const on = a.dataset.s === e.dataset.s; a.toggleAttribute("aria-current", on); if (on) { const box = a.closest("#list"), r = a.offsetTop; if (box && (r < box.scrollTop || r > box.scrollTop + box.clientHeight - 60)) box.scrollTop = r - box.clientHeight / 2; } }
    if (ask !== undefined) { const i = e.querySelector("[data-filter]"); if (i) { i.value = ask; sift(i.dataset.filter); } ask = undefined; }
    run(e);
  }
  function run(e) {
    clearInterval(tick); const c = e.querySelector("[data-clock]"); if (!c) return; const from = +c.dataset.clock, up = c.dataset.dir === "up"; const id = c.dataset.keep, kept = id && clocks[id], going = () => !c.dataset.while || test(c.dataset.while, derive()); let t = kept ? kept.t + (kept.on ? (up ? 1 : -1) * Math.round((Date.now() - kept.at) / 1000) : 0) : from; if (t < 0) t = 0; const draw = () => { if (id) { clocks[id] = { t, at: Date.now(), on: going() }; S[`clock.${id}`] = clock(t); } c.textContent = clock(t); e.style.setProperty("--t", `${Math.max(0, t / from * 100)}%`); }; draw();
    tick = setInterval(() => { if (!going()) { if (id) clocks[id].on = false; return; } t += up ? 1 : -1; if (t < 0) { clearInterval(tick); if (id) delete clocks[id]; if (c.dataset.then) location.hash = c.dataset.then; return; } draw(); }, 1000);
  }
  const here = () => decodeURIComponent(location.hash.slice(1)) || "today";
  function route() { const id = here(), back = trail.at(-2) === id; if (back) trail.pop(); else if (trail.at(-1) !== id) trail.push(id); show(id, back); }
  document.addEventListener("click", (ev) => {
    const e = ev.target.closest("a,button,[data-close]"); if (!e) return; if (e.closest("#phone")) act(e); if (e.hasAttribute("data-close")) { ev.preventDefault(); return leave(); } if (e.id === "reset") { S = { ...start }; clocks = {}; trail = []; paint(); location.hash = "today"; toast("Started again"); }
    const to = e.tagName === "A" ? e.getAttribute("href") : ""; if (!to?.startsWith("#")) return; ev.preventDefault(); const id = to.slice(1);
    if (id === here()) return; if (trail.at(-2) === id || (e.hasAttribute("data-back") && trail.length > 1)) return history.back();
    if (el(here())?.classList.contains("sheet")) { trail.pop(); return location.replace(to); } location.hash = id;
  });
  const leave = () => { const e = el(here()); if (trail.length > 1) history.back(); else location.hash = e.dataset.over || "today"; };
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && el(here())?.classList.contains("sheet")) leave(); });
  document.addEventListener("input", (ev) => {
    const i = ev.target; if (i.dataset.key) { S[i.dataset.key.replace("@", derive().view)] = i.value; paint(); } if (i.dataset.filter) sift(i.dataset.filter);
    if (i.id === "find") for (const a of $("#index a[data-s]")) a.hidden = !a.textContent.toLowerCase().includes(i.value.toLowerCase());
  });
  // Lists filter by text (data-filter="list") and by tag buttons (data-tag="list:tag"); an item needs every chosen tag.
  function sift(list) {
    const q = ($(`[data-filter="${list}"]`).find((i) => i.closest(".scr:not([hidden])"))?.value || "").trim().toLowerCase(), on = $(`[data-tag^="${list}:"][aria-pressed=true]`), tags = [...new Set(on.map((t) => t.dataset.tag.split(":")[1]))], D = derive(), words = q.split(/\s+/).filter(Boolean); let n = 0;
    for (const it of $(`[data-list="${list}"]>*`)) { const k = `${it.dataset.k || it.textContent} `.toLowerCase(), t = (it.dataset.tags || "").split(","), ok = (!it.dataset.if || test(it.dataset.if, D)) && words.every((w) => k.includes(w)) && tags.every((x) => t.includes(x)); it.hidden = !ok; it.style.display = ok ? "" : "none"; if (ok) n++; }
    for (const e of $(`[data-none="${list}"]`)) e.hidden = n > 0; for (const e of $(`[data-count="${list}"]`)) e.textContent = n;
    // Nothing matched: rank the allowed items by how much they do match, and say what is missing.
    const near = $(`[data-near="${list}"]>*`).map((it) => { const k = it.dataset.k.toLowerCase(), t = it.dataset.tags.split(","), miss = [...words.filter((w) => !k.includes(w)), ...tags.filter((x) => !t.includes(x)).map((x) => on.find((b) => b.dataset.tag === `${list}:${x}`).dataset.label ?? on.find((b) => b.dataset.tag === `${list}:${x}`).textContent)]; return { it, miss, ok: !it.dataset.if || test(it.dataset.if, D) }; }).sort((a, b) => b.ok - a.ok || a.miss.length - b.miss.length);
    near.forEach(({ it, miss, ok }, i) => { const show = ok && i < 3; it.hidden = !show; it.style.display = show ? "" : "none"; it.style.order = i; const m = it.querySelector("[data-miss]"); if (m) m.textContent = miss.length ? `Not a match for: ${miss.join(", ").toLowerCase()}` : "Matches"; });
  }
  document.addEventListener("click", (ev) => { const t = ev.target.closest("[data-tag]"); if (!t) return; const on = t.getAttribute("aria-pressed") !== "true"; if (t.dataset.one) for (const o of $(`[data-one="${t.dataset.one}"]`)) o.setAttribute("aria-pressed", false); for (const o of $(`[data-tag="${t.dataset.tag}"]`)) o.setAttribute("aria-pressed", on); sift(t.dataset.tag.split(":")[0]); });
  addEventListener("hashchange", route); window.PROTO.go = (id) => { location.hash = id; }; window.PROTO.state = () => derive(); window.PROTO.raw = () => S; window.PROTO.restart = (id) => { S = { ...start }; clocks = {}; trail = []; for (const o of $(".scr", phone)) o.hidden = true; paint(); if (id) { history.replaceState(null, "", `#${id}`); route(); } }; route();
  for (const l of new Set($("[data-list]").map((e) => e.dataset.list))) sift(l);
})();
