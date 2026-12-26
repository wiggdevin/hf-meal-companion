/** Journey A3: get this week's groceries, add an item, tick one, remove a kitchen item, share the list. */
import { setTimeout as sleep } from "node:timers/promises";
import { missingToolSteps, requestIdFor } from "./jados-journey.agent.mjs";
import { sqlUuid } from "./jados-journey.stack.mjs";
import { btn, fld, openAt, role, tap, visible } from "./jados-journey.ui.mjs";

const MANUAL = "paper towels", KITCHEN = "Replay rice", STOCK_GRAMS = 500;
const picked = (s) => s.lines.filter((l) => l.name !== MANUAL);
const manualKept = (s) => s.lines.filter((l) => l.origin === "manual" && l.name === MANUAL).length === 1;
const shopping = (h, id) => {
  const u = sqlUuid(id);
  return h.qj(`select json_build_object(
    'periods', (select coalesce(json_agg(json_build_object('start_date', start_date, 'end_date', end_date, 'people', people)
      order by start_date), '[]') from shopping_periods where user_id = ${u} and deleted_at is null),
    'lines', (select coalesce(json_agg(json_build_object('name', name, 'origin', origin, 'need', need_grams,
      'suggested', purchase_conversion_status = 'estimated', 'checked', checked) order by name), '[]')
      from shopping_lines where user_id = ${u} and deleted_at is null),
    'pantry', (select coalesce(json_agg(json_build_object('name', name, 'grams', confirmed_grams) order by name), '[]')
      from shopping_pantry where user_id = ${u} and deleted_at is null))`); };
const seedKitchen = (h, id) => h.q(`insert into shopping_pantry (user_id, name, identity, confirmed_grams)
  values (${sqlUuid(id)}, '${KITCHEN}', '{"foodRefId":null,"foodDbId":null,"catalogFoodRevisionId":null,"purchaseState":"raw","variantKey":"replay-rice"}',
    ${STOCK_GRAMS})`);
const openShop = (p, o) => openAt(p, `${o}/shop`, role(p, "region", "This week's groceries"), 4_000);
const openKitchen = async (p) => {
  await tap(p, "More"); await tap(p, "Your kitchen", { settle: 1_500 }); return role(p, "dialog", "Your kitchen"); };
const add = async (p, name) => { await fld(p, "Add something else", name); await sleep(300); };
/** The guided sheet, without a store: a store search needs the network. Returns the names it had ticked. */
async function getGroceries(p, people) {
  await tap(p, await visible(p, "Get my groceries") ? "Get my groceries" : "Add this week's foods", { settle: 1_500 });
  const foods = role(p, "dialog", "This week's foods"); await role(foods, "checkbox").first().waitFor({ timeout: 60_000 });
  await role(foods, "button", /^For \d+ (person|people), /).click(); const size = role(foods, "group", "People");
  for (let n = Number(await size.locator("output").innerText()); n < people; n += 1) await btn(size, "More people").click();
  await sleep(1_500);
  const ticked = await foods.getByRole("checkbox", { checked: true }).evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  await role(foods, "button", /^(Find a store near me|Next: your store)$/).click();
  await btn(role(p, "dialog", "Your store"), "Make it without a store").click();
  await btn(role(p, "dialog", "Your list is ready"), "Start shopping").click({ timeout: 90_000 }); await sleep(3_000); return ticked; }

export async function humanA3(h) {
  const { page } = h.phones.human, read = () => shopping(h, h.accounts.H.id); let list = null;
  await h.s("A3-H1", "Get this week's groceries for two", "Get my groceries → People 2 → Make it without a store",
    "One list for two; every ticked food once", async () => {
    await openShop(page, h.origin); const before = await h.shot(page, "a3-h1-before"), held = read();
    const ticked = await getGroceries(page, 2); list = read();
    const missing = ticked.filter((t) => list.lines.filter((l) => t === l.name || t.startsWith(`${l.name}, `)).length !== 1);
    return { actual: `before=${held.lines.length} ticked=${ticked.length} saved=${list.lines.length} missing=${missing.length}`,
      pass: !held.lines.length && ticked.length > 0 && list.lines.length === ticked.length && !missing.length
        && list.lines.every((l) => l.suggested) && list.periods.length === 1 && list.periods[0].people === 2,
      persisted: list, before, after: await h.shot(page, "a3-h1-after") }; });
  await h.s("A3-H2", "Add an item by hand, twice", `Add something else: ${MANUAL} ×2`, "One line; the foods are kept", async () => {
    if (!list?.lines.length) return { actual: "blocked: no list", blocked: true };
    await add(page, MANUAL); await tap(page, "Add", { settle: 3_000 }); await add(page, MANUAL);
    const again = await btn(page, /^Add( new)?$/).first().isEnabled(), now = read();
    return { actual: `manual=${manualKept(now)} again=${again} foods=${picked(now).length}/${list.lines.length}`,
      pass: manualKept(now) && !again && JSON.stringify(picked(now)) === JSON.stringify(list.lines),
      persisted: now, after: await h.shot(page, "a3-h2-after") }; });
  await h.s("A3-H3", "Tick a food in the store", "Tap one food", "Saved; the count is right after a reload", async () => {
    const name = read().lines.find((l) => !l.checked)?.name; if (!name) return { actual: "blocked: nothing to buy", blocked: true };
    await openShop(page, h.origin); await role(page, "checkbox", new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, to buy`)).click();
    await sleep(3_000); const now = read(); await openShop(page, h.origin);
    const said = await role(page, "progressbar", "In your cart").getAttribute("aria-valuetext");
    return { actual: `checked=${now.lines.filter((l) => l.checked).length} said="${said}"`,
      pass: now.lines.filter((l) => l.checked).map((l) => l.name).join() === name && said === `1 of ${now.lines.length} in your cart`,
      persisted: now, after: await h.shot(page, "a3-h3-after") }; });
  await h.s("A3-H4", "Remove a kitchen item", "More → Your kitchen → Remove", "Gone after reload; the list is kept", async () => {
    seedKitchen(h, h.accounts.H.id); const was = read(); await openShop(page, h.origin); const kitchen = await openKitchen(page);
    const before = await h.shot(page, "a3-h4-before");
    await btn(kitchen, `Remove ${KITCHEN} from Have already`).click(); await sleep(3_000);
    await openShop(page, h.origin); const shown = (await (await openKitchen(page)).innerText()).includes(KITCHEN), now = read();
    return { actual: `before=${was.pantry.length} after=${now.pantry.length} shown=${shown}`,
      pass: was.pantry.length === 1 && was.pantry[0].grams === STOCK_GRAMS && !now.pantry.length && !shown
        && JSON.stringify(now.lines) === JSON.stringify(was.lines),
      persisted: { pantry: now.pantry }, before, after: await h.shot(page, "a3-h4-after") }; });
  await h.s("A3-H5", "Take the list out of the app", "Share this list", "Every item once, nothing before the tap", async () => {
    await openShop(page, h.origin); const early = await page.evaluate(() => window.__sharedText ?? null);
    await tap(page, "Share this list", { settle: 1_000 });
    const text = (await page.evaluate(() => window.__sharedText)) ?? "", { lines } = read();
    const rows = text.split("\n").filter((r) => /^\s*[☐☑]/u.test(r)).map((r) => r.replace(/^\s*[☐☑]\s*/u, "").split(" — ")[0]).sort();
    h.gapNote("The shopping list leaves the app as text only; there is no file export");
    h.gapNote("Shop has no people per meal, no price entry and no store comparison");
    return { actual: `early=${early !== null} rows=${rows.length}/${lines.length}`,
      pass: early === null && lines.length > 0 && JSON.stringify(rows) === JSON.stringify(lines.map((l) => l.name).sort()),
      after: await h.shot(page, "a3-h5-after") }; }); }
export const humanPinned = (h) =>
  h.gap("A2-H5", "Pinned foods kept", "(no control)", "Pinned kept", "Shop has no control that pins a food to the plan");
export async function agentA3(h) {
  const mcp = h.mcp, read = () => shopping(h, h.accounts.G.id); let period = null;
  await h.s("A3-G1", "Read the list", "list_shopping_lists → get_shopping_list", "Matches saved lines", async () => {
    await openShop(h.phones.agent.page, h.origin); await getGroceries(h.phones.agent.page, 2);
    const saved = read(), lists = await mcp.call("list_shopping_lists"); period = lists.payload?.periods?.[0]?.id ?? null;
    const got = await mcp.call("get_shopping_list", { periodId: period }), key = (n, x) => `${n}=${x ?? "unknown"}`;
    const theirs = (got.payload?.lines ?? []).map((l) => key(l.name, l.needGrams)).sort();
    const ours = saved.lines.map((l) => key(l.name, l.need)).sort();
    return { actual: `lists=${lists.status} got=${got.status} ${theirs.length}/${ours.length}`,
      pass: ours.length > 0 && JSON.stringify(theirs) === JSON.stringify(ours), persisted: saved }; });
  await h.s("A3-G2", "Add a manual item, then retry", `add_shopping_item ×2`, "One line; the other lines unchanged", async () => {
    const before = picked(read());
    const args = { periodId: period, name: MANUAL, requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-add") };
    const one = await mcp.call("add_shopping_item", args), two = await mcp.call("add_shopping_item", args), now = read();
    const sameId = Boolean(one.payload?.line?.id) && one.payload.line.id === two.payload?.line?.id;
    return { actual: `${one.status}/${two.status} same=${sameId} manual=${manualKept(now)}`,
      pass: sameId && manualKept(now) && JSON.stringify(picked(now)) === JSON.stringify(before), persisted: now }; });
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
  await missingToolSteps(h, [["A3-G4", "Get this week's groceries", "build or scale a shopping list"],
    ["A3-G5", "Remove a pantry item", "remove a pantry item"]]); }
