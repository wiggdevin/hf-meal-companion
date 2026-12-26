// Plain links move between screens (#id). State lives in S; the data- attributes are listed in README.md.
(() => {
  const { screens, assets, dishes, target, slots, cart, start } = window.PROTO, $ = (q, r = document) => [...r.querySelectorAll(q)];
  let S = { ...start }, trail = [], pos = {}, tick, ask;
  const phone = document.querySelector("#phone"), scrim = document.querySelector("#scrim"), toastEl = document.querySelector("#toast");
  const el = (id) => phone.querySelector(`[data-id="${CSS.escape(id)}"]`);
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  function derive() {
    const D = { ...S }, eaten = { kcal: 0, p: 0, c: 0, f: 0 }, plan = { kcal: 0, p: 0, c: 0, f: 0 }; let n = 0, next = null;
    const add = (t, d) => { for (const k in t) t[k] += d[k]; };
    for (const [k, label, time] of slots) {
      const z = +(S[`size.${k}`] || 1), o = dishes[S[k]], d = z === 1 ? o : { ...o, kcal: o.kcal * z, p: Math.round(o.p * z), c: Math.round(o.c * z), f: Math.round(o.f * z) }; D[`${k}.name`] = d.name; D[`${k}.trim`] = fmt(o.kcal * 0.75); D[`${k}.kcal`] = fmt(d.kcal); D[`${k}.time`] = S[`time.${k}`] || time; for (const m of ["p", "c", "f"]) D[`${k}.${m}`] = d[m];
      if (S[`skip.${k}`]) continue; add(plan, d); if (S[`ate.${k}`]) { add(eaten, d); n++; } else next ??= [k, label, D[`${k}.time`], d];
    }
    for (const x of (S.extra || "").split(",").filter(Boolean)) { const [id, k = 1] = x.split("*"), d = dishes[id]; if (d) { const part = Object.fromEntries(["kcal", "p", "c", "f"].map((m) => [m, d[m] * k])); add(eaten, part); add(plan, part); } }
    for (const m of ["kcal", "p", "c", "f"]) { const x = +S[`more.${m}`] || 0; eaten[m] += x; plan[m] += x; }
    for (const m of ["kcal", "p", "c", "f"]) { const left = target[m] - eaten[m]; D[`${m}Target`] = fmt(target[m]); D[`${m}Eaten`] = fmt(eaten[m]); D[`${m}Left`] = fmt(Math.max(0, left)); D[`${m}Over`] = left < 0 ? fmt(-left) : ""; D[`${m}Pct`] = Math.min(100, eaten[m] / target[m] * 100); D[`${m}LeftPct`] = Math.max(0, left / target[m] * 100); D[`${m}Plan`] = fmt(plan[m]); }
    D.mealsEaten = n; D.allEaten = n === slots.length ? "1" : ""; D.nextSlot = next ? next[0] : ""; D.next = next ? next[0] : "dinner"; D.nextLabel = next ? next[1] : "All done"; D.nextLower = next ? next[1].toLowerCase() : ""; D.nextTime = next ? next[2] : ""; D.nextName = next ? next[3].name : ""; D.nextKcal = next ? fmt(next[3].kcal) : ""; D.nextDish = next ? S[next[0]] : S.dinner; D.nextNumber = Math.min(n + 1, slots.length);
    D.nextShort = D.nextLower.split(" ").pop(); D.view = S.view || (next ? next[0] : "dinner"); D.v = S[D.view]; D["v.label"] = slots.find((x) => x[0] === D.view)[1]; D["v.lower"] = D["v.label"].toLowerCase(); D["v.short"] = D["v.lower"].split(" ").pop(); D["v.note"] = S[`note.${D.view}`] || ""; for (const m of ["name", "kcal", "time", "p", "c", "f"]) D[`v.${m}`] = D[`${D.view}.${m}`];
    const got = cart.filter(([k]) => S[`got.${k}`]); D.shopGot = got.length; D.shopTotal = cart.length; D.shopLeft = cart.length - got.length; D.shopPct = got.length / cart.length * 100; D.shopSpent = got.reduce((a, c) => a + c[3], 0).toFixed(2); D.shopTrip = cart.reduce((a, c) => a + c[3], 0).toFixed(2);
    for (const day of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]) { D[`w.${day}.name`] = dishes[S[`w.${day}`]].name; D[`w.${day}.kcal`] = fmt(dishes[S[`w.${day}`]].kcal); }
    D.planned = Object.keys(S).filter((k) => k.startsWith("plan.") && S[k]).length || ""; D.waterPct = Math.min(100, +S.water / 8 * 100); D.waterLeft = Math.max(0, 8 - S.water);
    return D;
  }
  const test = (e, D) => e.replaceAll("@", D.view).split("&").every((x) => { x = x.trim(); let m; if ((m = x.match(/^(.+?)(!=|=)(.*)$/))) return (String(D[m[1]] ?? "") === m[3]) === (m[2] === "="); return x[0] === "!" ? !D[x.slice(1)] : !!D[x]; });
  const src = (r) => $("img[data-a]:not([src]),video[data-a]:not([src])", r).forEach((i) => { i.src = assets[i.dataset.a]; });
  function paint(root = phone) {
    const D = derive();
    for (const e of $("[data-if]", root)) e.hidden = !test(e.dataset.if, D);
    for (const e of $("[data-on]", root)) { const on = test(e.dataset.on, D); if (e.getAttribute("role") === "switch") e.setAttribute("aria-checked", on); else if (e.tagName === "BUTTON") e.setAttribute("aria-pressed", on); else e.toggleAttribute("data-lit", on); }
    for (const e of $("[data-key]", root)) { const k = e.dataset.key.replace("@", D.view); if (e !== document.activeElement && k in S) e.value = S[k]; else if (e !== document.activeElement && e.dataset.key.includes("@")) e.value = ""; }
    for (const e of $("[data-delta]", root)) { const n = Math.round(dishes[e.dataset.delta].kcal - String(D["v.kcal"]).replace(",", "")); e.textContent = n === 0 ? "Same calories" : `${Math.abs(n)} kcal ${n > 0 ? "more" : "less"}`; }
    for (const e of $("[data-text]", root)) { const v = String((e.dataset.or && !D[e.dataset.text] ? e.dataset.or : D[e.dataset.text]) ?? ""); if (e.textContent !== v) e.textContent = v; }
    for (const e of $("[data-amt]", root)) { const [k, base] = e.dataset.per.split("/"), v = e.dataset.amt * (S[k] || base) / base; e.textContent = Math.round(v); }
    for (const e of $("[data-bar]", root)) e.style.setProperty("--v", `${D[e.dataset.bar] || 0}%`);
    for (const e of $("[data-href]", root)) e.setAttribute("href", `#${D[e.dataset.href]}`);
    for (const e of $("[data-vis]", root)) { const id = D[e.dataset.vis]; if (e.dataset.now === id) continue; e.dataset.now = id; const d = dishes[id]; e.className = `vis${d.photo ? "" : ` cuts k${d.cuts.length}`}`; e.innerHTML = (d.photo ? [`meal-art/${d.photo}.webp`] : d.cuts.map((c) => `food-art/${c}.webp`)).map((a, i) => `<img data-a="${a}" alt="${i ? "" : d.name}">`).join(""); if (e.closest(".scr:not([hidden])")) src(e); }
  }
  const put = (text) => { for (const part of text.replaceAll("@", derive().view).split(";")) { const m = part.match(/^\s*([^=+]+?)\s*(\+?=)(.*)$/); if (!m) continue; S[m[1]] = m[2] === "+=" ? [S[m[1]], m[3]].filter(Boolean).join(",") : m[3].trim(); } };
  function act(e) {
    const d = e.dataset; if (d.set) put(d.set); if (d.toggle) { const k = d.toggle.replace("@", derive().view); S[k] = S[k] ? "" : "1"; }
    if (d.step) { const by = +(d.by || 1), v = +(S[d.step] ?? d.from ?? 0) + by; S[d.step] = String(Math.round(Math.min(+(d.max ?? 1e9), Math.max(+(d.min ?? 0), v)) * 100) / 100); }
    if (d.food) { const [name, ...n] = d.food.split("|"), [k, per, or] = (d.times || "").split("/"), z = k ? (S[k] || or) / per : 1; ["kcal", "p", "c", "f"].forEach((m, i) => { S[`more.${m}`] = String((+S[`more.${m}`] || 0) + n[i] * z); }); S["l.what"] = name; S["l.kcal"] = fmt(n[0] * z); S["l.added"] = "1"; }
    if (d.type) { const v = S[d.type] || ""; S[d.type] = d.ch === "back" ? v.slice(0, -1) : (v + d.ch).slice(0, +(d.len || 5)); }
    if (d.plan) { const day = S.pday || "Sun", slot = S.pslot || "dinner"; S[`plan.${d.plan}`] = "1"; if (day === "Sat") S[slot] = d.plan; else if (slot === "dinner") S[`w.${day}`] = d.plan; }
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
    clearInterval(tick); const c = e.querySelector("[data-clock]"); if (!c) return; const from = +c.dataset.clock, up = c.dataset.dir === "up"; let t = from; const draw = () => { c.textContent = clock(t); e.style.setProperty("--t", `${Math.max(0, t / from * 100)}%`); }; draw();
    tick = setInterval(() => { if (c.dataset.while && !test(c.dataset.while, derive())) return; t += up ? 1 : -1; if (t < 0) { clearInterval(tick); if (c.dataset.then) location.hash = c.dataset.then; return; } draw(); }, 1000);
  }
  const here = () => decodeURIComponent(location.hash.slice(1)) || "today";
  function route() { const id = here(), back = trail.at(-2) === id; if (back) trail.pop(); else if (trail.at(-1) !== id) trail.push(id); show(id, back); }
  document.addEventListener("click", (ev) => {
    const e = ev.target.closest("a,button,[data-close]"); if (!e) return; if (e.closest("#phone")) act(e); if (e.hasAttribute("data-close")) { ev.preventDefault(); return leave(); } if (e.id === "reset") { S = { ...start }; trail = []; paint(); location.hash = "today"; toast("Started again"); }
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
    const q = ($(`[data-filter="${list}"]`).find((i) => i.closest(".scr:not([hidden])"))?.value || "").trim().toLowerCase(), tags = $(`[data-tag^="${list}:"][aria-pressed=true]`).map((t) => t.dataset.tag.split(":")[1]); let n = 0;
    for (const it of $(`[data-list="${list}"]>*`)) { const k = `${it.dataset.k || it.textContent} `.toLowerCase(), t = (it.dataset.tags || "").split(","), ok = (!q || q.split(/\s+/).every((w) => k.includes(w))) && tags.every((x) => t.includes(x)); it.hidden = !ok; it.style.display = ok ? "" : "none"; if (ok) n++; }
    for (const e of $(`[data-none="${list}"]`)) e.hidden = n > 0; for (const e of $(`[data-count="${list}"]`)) e.textContent = n;
  }
  document.addEventListener("click", (ev) => { const t = ev.target.closest("[data-tag]"); if (!t) return; t.setAttribute("aria-pressed", t.getAttribute("aria-pressed") !== "true"); sift(t.dataset.tag.split(":")[0]); });
  addEventListener("hashchange", route); window.PROTO.go = (id) => { location.hash = id; }; window.PROTO.state = () => derive(); window.PROTO.raw = () => S; window.PROTO.restart = (id) => { S = { ...start }; trail = []; for (const o of $(".scr", phone)) o.hidden = true; paint(); if (id) { history.replaceState(null, "", `#${id}`); route(); } }; route();
  for (const l of new Set($("[data-list]").map((e) => e.dataset.list))) sift(l);
})();
