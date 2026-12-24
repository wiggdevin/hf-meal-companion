/** Journey A3: scale dinner 2→4, remove pantry item, price a package, compare stores, share list. */
import { setTimeout as sleep } from "node:timers/promises";
import { missingToolSteps, requestIdFor } from "./jados-journey.agent.mjs";
import { sqlUuid } from "./jados-journey.stack.mjs";
import { btn, collapse, fld, openAt, openSettings, planRecipe, role, tap, todayFacts } from "./jados-journey.ui.mjs";

const MANUAL = "paper towels", PACKAGE_GRAMS = 227, PACKAGE_PRICE = 3, STOCK_GRAMS = 500;
const DEARER = "North Market", CHEAPER = "South Market"; const planLines = (s) => s.lines.filter((l) => l.origin === "plan");
const manualKept = (s) => s.lines.filter((l) => l.origin === "manual" && l.name === MANUAL).length === 1;
const tab = async (p, n) => { await role(p, "tab", n).click(); await sleep(1_200); };
const shopping = (h, id) => {
  const u = sqlUuid(id);
  return h.qj(`select json_build_object(
    'periods', (select coalesce(json_agg(json_build_object('start_date', start_date, 'end_date', end_date, 'people', people,
      'currency', currency) order by start_date), '[]') from shopping_periods where user_id = ${u} and deleted_at is null),
    'lines', (select coalesce(json_agg(json_build_object('name', name, 'origin', origin, 'need', need_grams,
      'stock', confirmed_stock_grams, 'buy', buy_grams, 'checked', checked, 'pinned', pinned) order by name), '[]')
      from shopping_lines where user_id = ${u} and deleted_at is null),
    'pantry', (select coalesce(json_agg(json_build_object('name', name, 'grams', confirmed_grams) order by name), '[]')
      from shopping_pantry where user_id = ${u} and deleted_at is null),
    'prices', (select coalesce(json_agg(json_build_object('name', name, 'basis', basis, 'amount', amount,
      'grams', grams_per_unit, 'currency', currency) order by name), '[]')
      from user_price_quotes where user_id = ${u} and deleted_at is null))`); };
const seedStores = (h, id) => {
  const u = sqlUuid(id);
  for (const [place, name, amt] of [["replay-north", DEARER, 6], ["replay-south", CHEAPER, 4.5]])
    h.q(`insert into user_stores (user_id, place_id, name) values (${u}, '${place}', '${name}');
      insert into user_price_quotes (user_id, request_id, request_fingerprint, food_key, name, store_id, store_name,
        basis, amount, quantity, unit, currency, observed_at) values
      (${u}, gen_random_uuid(), 'replay', 'name:${MANUAL}', '${MANUAL}', '${place}', '${name}', 'each', ${amt}, 1, 'each', 'USD', now())`);
};
const assigned = (h, id) => h.qj(`select coalesce(json_object_agg(name, n), '{}') from (
  select s.name, count(*) n from shopping_lines l join user_stores s on s.user_id = l.user_id and s.place_id = l.store_place_id
  where l.user_id = ${sqlUuid(id)} and l.deleted_at is null group by s.name) t`) ?? {};
const gramsBySlot = (h, id) => h.qj(`select coalesce(json_object_agg(slot, grams order by slot), '{}') from (
  select s->>'slotId' slot, sum((s->>'requiredGrams')::numeric) grams from shopping_lines l, jsonb_array_elements(l.sources) s
  where l.user_id = ${sqlUuid(id)} and l.deleted_at is null and s->>'requiredGrams' is not null group by 1) t`);
const openShop = (p, o) => openAt(p, `${o}/shop`, role(p, "tab", "Plan"), 4_000);
const openDetails = async (p, name) => {
  const d = btn(p, `Details for ${name}`); if (await d.getAttribute("aria-expanded") !== "true") { await d.click(); await sleep(800); }
};
const acceptPreview = async (p) => {
  await tap(p, "Preview changes", { settle: 500 });
  const accept = btn(p, "Accept plan and list"); await accept.waitFor({ timeout: 60_000 });
  const text = collapse(await role(p, "region", "Plan and shopping preview").innerText());
  await accept.click(); await sleep(6_000); return (/Add \d+\s*Change \d+\s*Remove \d+/.exec(text) ?? ["no counts"])[0]; };
const planFor = async (p, n) => { await tab(p, "Plan"); await fld(p, "People", n); return acceptPreview(p); };
export async function humanA3(h) {
  const { page } = h.phones.human, read = () => shopping(h, h.accounts.H.id); let two = null, line = null;
  await h.s("A3-H1", "Plan dinner for two", `Add ${MANUAL}; People 2 → Accept`, "Saved only after Accept", async () => {
    await openShop(page, h.origin); const before = await h.shot(page, "a3-h1-before");
    await fld(page, "Add something else", MANUAL); await tap(page, "Add", { settle: 3_000 });
    const held = read(), counts = await planFor(page, 2); two = read();
    line = planLines(two).filter((l) => l.need > PACKAGE_GRAMS).sort((a, b) => b.need - a.need)[0] ?? null;
    return { actual: `before=${planLines(held).length} preview="${counts}" saved=${planLines(two).length} manual=${manualKept(two)}`,
      pass: !planLines(held).length && planLines(two).length > 0 && manualKept(two)
        && two.periods.length === 1 && two.periods[0].people === 2,
      persisted: two, before, after: await h.shot(page, "a3-h1-after") }; });
  await h.s("A3-H2", "Scale dinner from two to four", "People 4 → Accept", "Known amounts double; manual kept", async () => {
    if (!two || !planLines(two).length) return { actual: "blocked: no list for two people", blocked: true };
    const before = await h.shot(page, "a3-h2-before"), counts = await planFor(page, 4), four = read();
    const was = new Map(planLines(two).map((l) => [l.name, l.need]));
    const wrong = planLines(four).filter((l) => (l.need === null ? was.get(l.name) !== null
      : Math.abs(l.need - 2 * (was.get(l.name) ?? NaN)) > 0.01 || !was.has(l.name)));
    return { actual: `preview="${counts}" lines=${planLines(four).length} wrong=${wrong.length} manual=${manualKept(four)}`,
      pass: !wrong.length && planLines(four).length === planLines(two).length && manualKept(four)
        && four.periods.length === 1 && four.periods[0].people === 4,
      persisted: four, before, after: await h.shot(page, "a3-h2-after") }; });
  await h.s("A3-H3", "Remove a pantry item", `Confirm ${STOCK_GRAMS} g → Pantry → Remove`, "Gone after reload", async () => {
    if (!line) return { actual: "blocked: no planned line above one package", blocked: true };
    await tab(page, "List"); await openDetails(page, line.name);
    await page.getByLabel("Have already (grams)").first().fill(String(STOCK_GRAMS));
    await tap(page, "Confirm stock", { settle: 3_500 }); const held = read();
    await tab(page, "Pantry"); const before = await h.shot(page, "a3-h3-before");
    await tap(page, `Remove ${line.name} from Have already`, { settle: 3_000 });
    await openShop(page, h.origin); await tab(page, "Pantry");
    const shown = (await page.getByRole("tabpanel").innerText()).includes(line.name), now = read();
    return { actual: `${line.name}: confirm=${held.pantry.length} remove=${now.pantry.length} shown=${shown}`,
      pass: held.pantry.length === 1 && held.pantry[0].grams === STOCK_GRAMS && !now.pantry.length && !shown && manualKept(now),
      persisted: { pantry: now.pantry }, before, after: await h.shot(page, "a3-h3-after") }; });
  await h.s("A3-H4", "Price one package", `Shop mode → $${PACKAGE_PRICE}/${PACKAGE_GRAMS} g → Budget`,
    "Whole packages; unknown named", async () => {
    if (!line) return { actual: "blocked: no planned line above one package", blocked: true };
    await tab(page, "List"); await tap(page, "Shop", { settle: 2_000 }); const mode = role(page, "dialog", "Shop mode");
    await role(mode, "checkbox", new RegExp(`^${line.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, to buy`)).click();
    const price = role(mode, "group", `Price for ${line.name}`);
    await role(price, "textbox", "Currency for this list").fill("USD"); await btn(price, "Save currency").click();
    await role(price, "textbox", "Price (USD)").fill(PACKAGE_PRICE.toFixed(2));
    await role(price, "textbox", "For").fill(String(PACKAGE_GRAMS)); await btn(price, "Save").click(); await sleep(2_500);
    const before = await h.shot(page, "a3-h4-before"); await btn(mode, "Exit").click();
    await openShop(page, h.origin); await tab(page, "Budget"); await sleep(1_500);
    const text = collapse(await page.getByRole("tabpanel").innerText()), now = read();
    const row = now.lines.find((l) => l.name === line.name), packs = Math.ceil((row.buy ?? row.need - (row.stock ?? 0)) / PACKAGE_GRAMS);
    const total = `$${(packs * PACKAGE_PRICE).toFixed(2)}`, said = (/Known so far .*?priced/.exec(text) ?? ["no total"])[0];
    return { actual: `${packs} pkg = ${total}; "${said}"`,
      pass: packs > 1 && said === `Known so far ${total} · 1 of ${now.lines.length} priced`,
      persisted: { prices: now.prices, line: row }, before, after: await h.shot(page, "a3-h4-after") }; });
  await h.s("A3-H5", "Compare stores", `Saved stores → Use ${CHEAPER}`, "Lower bounds; no winner; tap assigns", async () => {
    seedStores(h, h.accounts.H.id); await openShop(page, h.origin); await tab(page, "List");
    await tap(page, "Compare stores", { settle: 1_500 }); const card = role(page, "region", "Compare for this list");
    await role(card, "list", "Saved store comparisons").waitFor({ timeout: 15_000 });
    const text = collapse(await card.innerText()), before = await h.shot(page, "a3-h5-before");
    const open = read().lines.filter((l) => !l.checked).length, held = assigned(h, h.accounts.H.id);
    const use = btn(card, `Use ${CHEAPER}`); await use.click(); await use.waitFor({ state: "hidden", timeout: 30_000 }); await sleep(2_000);
    const after = assigned(h, h.accounts.H.id), winner = /is cheapest for all|Cheapest/.test(text);
    const bounds = ["At least $6.00", "At least $4.50"].filter((t) => text.includes(t)).length;
    return { actual: `bounds=${bounds}/2 winner=${winner} after=${JSON.stringify(after)} open=${open}`,
      pass: bounds === 2 && text.includes("No whole-list winner") && !winner && !Object.keys(held).length
        && Object.keys(after).length === 1 && after[CHEAPER] === open,
      persisted: after, before, after: await h.shot(page, "a3-h5-after") }; });
  await h.s("A3-H6", "Take the list out of the app", "Share or copy → Share", "Matches preview; no early share", async () => {
    await openShop(page, h.origin); await tab(page, "List"); await page.evaluate(() => { window.__sharedText = null; });
    await tap(page, "Share or copy this list", { settle: 1_500 }); const sheet = role(page, "dialog", "Share list");
    const shown = await sheet.getByLabel("Shared list preview").innerText();
    const early = await page.evaluate(() => window.__sharedText), before = await h.shot(page, "a3-h6-before");
    await btn(sheet, "Share").click(); await sleep(1_000);
    const text = (await page.evaluate(() => window.__sharedText)) ?? "", lines = read().lines;
    const rows = text.split("\n").filter((r) => /^\s*[☐☑✓✔]/u.test(r));
    const named = (r, n) => r.replace(/^\s*[☐☑✓✔]\s*/u, "").split(" — ")[0] === n;
    const miss = lines.filter((l) => rows.filter((r) => named(r, l.name)).length !== lines.filter((o) => o.name === l.name).length);
    h.gapNote("The shopping list leaves the app as text only; there is no file export");
    return { actual: `early=${early !== null} match=${text.trim() === shown.trim()} ${rows.length}/${lines.length} miss=${miss.length}`,
      pass: early === null && text.trim() === shown.trim() && lines.length > 0 && rows.length === lines.length && !miss.length,
      before, after: await h.shot(page, "a3-h6-after") }; });
  await h.s("A3-H7", "More people at dinner only", "Breakfast on → Dinner 5", "Dinner +25%; no odd names", async () => {
    await openShop(page, h.origin); await tab(page, "Plan"); const bf = btn(page, "Breakfast");
    if (await bf.getAttribute("aria-pressed") !== "true") { await bf.click(); await acceptPreview(page); }
    const was = gramsBySlot(h, h.accounts.H.id); await openShop(page, h.origin); await tab(page, "Plan");
    await tap(page, "Different for some meals", { settle: 800 }); const before = await h.shot(page, "a3-h7-before");
    await btn(page, "More diners for Dinner").click(); const counts = await acceptPreview(page), now = gramsBySlot(h, h.accounts.H.id);
    const grown = Object.keys(was).filter((s) => Math.abs((now[s] ?? 0) / was[s] - 1.25) < 0.001);
    const same = Object.keys(was).filter((s) => Math.abs((now[s] ?? 0) - was[s]) < 0.01);
    const saved = h.qj(`select json_agg(json_build_object('people', people, 'meals', meal_people)) from shopping_periods
      where user_id = ${sqlUuid(h.accounts.H.id)} and deleted_at is null`);
    const odd = planLines(read()).map((l) => l.name).filter((n) => /^water$|\bcooked\b/i.test(n) && !/^ready[- ]to[- ]eat/i.test(n));
    return { actual: `preview="${counts}" grown=${grown.join(",")} odd=${odd.length} saved=${JSON.stringify(saved)}`,
      pass: grown.length === 1 && same.length === Object.keys(was).length - 1 && same.length > 0 && !odd.length
        && saved.length === 1 && saved[0].people === 4 && JSON.stringify(saved[0].meals) === '{"dinner":5}' && manualKept(read()),
      persisted: { period: saved, grams: now }, before, after: await h.shot(page, "a3-h7-after") }; }); }
export async function humanPinned(h, swapTo) {
  const { page } = h.phones.human, read = () => shopping(h, h.accounts.H.id);
  const meals = async (b, n) => {
    await openSettings(page, h.origin); await tap(page, b, { settle: 800 }); await tap(page, `Change to ${n} meals`, { settle: 2_000 });
  };
  await h.s("A2-H5", "Pinned foods kept", `Pin; Meals 5→4; Meal 3→${swapTo}; re-plan`, "Pinned kept", async () => {
    const line = planLines(read()).find((l) => l.need > 0 && !l.checked && l.name !== "water");
    if (!line) return { actual: "blocked: no open planned line with an amount", blocked: true };
    await openShop(page, h.origin); await tab(page, "List"); await openDetails(page, line.name);
    await page.getByRole("checkbox", { name: "Keep this ingredient in my plan" }).first().click(); await sleep(2_500);
    const pinned = read().lines.filter((l) => l.pinned).map((l) => l.name), before = await h.shot(page, "a2-h5-before");
    await meals("Fewer meals", 4); await todayFacts(page, h.origin); await planRecipe(page, swapTo, "Meal 3");
    await openShop(page, h.origin); const counts = await planFor(page, 4), now = read();
    const kept = now.lines.find((l) => l.name === line.name) ?? null, after = await h.shot(page, "a2-h5-after");
    await meals("More meals", 5);
    return { actual: `pinned=${pinned.join(",")} preview="${counts}" kept=${kept ? `${kept.need}g/${kept.pinned}` : "gone"}`,
      pass: pinned.length === 1 && pinned[0] === line.name && Boolean(kept?.pinned) && kept.need > 0, persisted: now, before, after };
  }); }
export async function agentA3(h) {
  const mcp = h.mcp, read = () => shopping(h, h.accounts.G.id); let period = null;
  await h.s("A3-G1", "Read the list", "list_shopping_lists → get_shopping_list", "Matches saved lines", async () => {
    await openShop(h.phones.agent.page, h.origin); await planFor(h.phones.agent.page, 2);
    const saved = read(), lists = await mcp.call("list_shopping_lists"); period = lists.payload?.periods?.[0]?.id ?? null;
    const got = await mcp.call("get_shopping_list", { periodId: period }), key = (n, x) => `${n}=${x ?? "unknown"}`;
    const theirs = (got.payload?.lines ?? []).map((l) => key(l.name, l.needGrams)).sort();
    const ours = saved.lines.map((l) => key(l.name, l.need)).sort();
    return { actual: `lists=${lists.status} got=${got.status} ${theirs.length}/${ours.length}`,
      pass: ours.length > 0 && JSON.stringify(theirs) === JSON.stringify(ours), persisted: saved }; });
  await h.s("A3-G2", "Add a manual item, then retry", `add_shopping_item ×2`, "One line; plan unchanged", async () => {
    const before = planLines(read());
    const args = { periodId: period, name: MANUAL, requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-add") };
    const one = await mcp.call("add_shopping_item", args), two = await mcp.call("add_shopping_item", args), now = read();
    const sameId = Boolean(one.payload?.line?.id) && one.payload.line.id === two.payload?.line?.id;
    return { actual: `${one.status}/${two.status} same=${sameId} manual=${manualKept(now)}`,
      pass: sameId && manualKept(now) && JSON.stringify(planLines(now)) === JSON.stringify(before), persisted: now }; });
  await h.s("A3-G3", "Check the item off with an old revision", "set_shopping_checked current, then stale",
    "First saved; stale refused", async () => {
    const item = (await mcp.call("get_shopping_list", { periodId: period })).payload?.lines?.find((l) => l.name === MANUAL);
    const base = { periodId: period, lineId: item?.id, expectedRevision: item?.rev ?? item?.revision };
    const first = await mcp.call("set_shopping_checked", { ...base, checked: true,
      requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-check") });
    const stale = await mcp.call("set_shopping_checked", { ...base, checked: false,
      requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-stale") });
    const checked = read().lines.find((l) => l.name === MANUAL)?.checked;
    const ref = stale.payload?.error?.code ?? stale.payload?.error ?? stale.payload?.text ?? null;
    return { actual: `first=${first.payload?.line?.checked} stale=${JSON.stringify(ref)?.slice(0, 120)} saved=${checked}`,
      pass: first.payload?.line?.checked === true && !stale.payload?.line && checked === true, persisted: { checked } }; });
  await missingToolSteps(h, [["A3-G4", "Scale dinner from two to four", "build or scale a shopping list"],
    ["A3-G5", "Remove a pantry item", "remove a pantry item"], ["A3-G6", "Compare stores", "compare stores"]]); }
