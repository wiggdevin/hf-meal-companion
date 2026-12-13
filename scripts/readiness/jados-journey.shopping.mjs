/**
 * Journey A3 (plan "01 · Audit and repair"): scale dinner from two people to four, remove a pantry
 * item, price a package, compare stores and take the list out of the app. The person drives the
 * Shop screens; the agent works on a list its account built through the same screens.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { missingIntents, requestIdFor } from "./jados-journey.agent.mjs";
import { sql, sqlJson } from "./jados-journey.stack.mjs";
import { openSettings, planRecipe, tap, todayFacts } from "./jados-journey.ui.mjs";

const MANUAL = "paper towels";
const PACKAGE_GRAMS = 227;
const PACKAGE_PRICE = 3;
const STOCK_GRAMS = 500;
const DEARER = "North Market";
const CHEAPER = "South Market";
const step = (id, path, title, input, expected) => ({ case: "A3", path, id, title, input, expected });

/** Live shopping rows for one account, in name order and with no ids. */
function shopping(h, userId) {
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error("not a uuid");
  const u = `'${userId}'`;
  return sqlJson(h.stack, `select json_build_object(
    'periods', (select coalesce(json_agg(json_build_object('start_date', start_date, 'end_date', end_date, 'people', people,
      'currency', currency) order by start_date), '[]') from shopping_periods where user_id = ${u} and deleted_at is null),
    'lines', (select coalesce(json_agg(json_build_object('name', name, 'origin', origin, 'need', need_grams,
      'stock', confirmed_stock_grams, 'buy', buy_grams, 'checked', checked, 'pinned', pinned) order by name), '[]')
      from shopping_lines where user_id = ${u} and deleted_at is null),
    'pantry', (select coalesce(json_agg(json_build_object('name', name, 'grams', confirmed_grams) order by name), '[]')
      from shopping_pantry where user_id = ${u} and deleted_at is null),
    'prices', (select coalesce(json_agg(json_build_object('name', name, 'basis', basis, 'amount', amount, 'grams', grams_per_unit,
      'currency', currency) order by name), '[]') from user_price_quotes where user_id = ${u} and deleted_at is null))`);
}

/** Two saved stores and one price in each. Saving a store in the app needs a live place search, so these come from here. */
function seedStores(h, userId) {
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error("not a uuid");
  for (const [place, name, amount] of [["replay-north", DEARER, 6], ["replay-south", CHEAPER, 4.5]]) {
    sql(h.stack, `insert into user_stores (user_id, place_id, name) values ('${userId}', '${place}', '${name}');
      insert into user_price_quotes (user_id, request_id, request_fingerprint, food_key, name, store_id, store_name, basis, amount, quantity, unit, currency, observed_at)
      values ('${userId}', gen_random_uuid(), 'replay', 'name:${MANUAL}', '${MANUAL}', '${place}', '${name}', 'each', ${amount}, 1, 'each', 'USD', now())`);
  }
}

/** How many live lines are set to each saved store, by store name. */
const assigned = (h, userId) => sqlJson(h.stack, `select coalesce(json_object_agg(name, n), '{}') from (
  select s.name, count(*) n from shopping_lines l join user_stores s on s.user_id = l.user_id and s.place_id = l.store_place_id
  where l.user_id = '${userId}' and l.deleted_at is null group by s.name) t`) ?? {};

const tab = async (page, name) => { await page.getByRole("tab", { name, exact: true }).click(); await sleep(1_200); };
/** Known planned grams per meal slot, over every live line. */
const gramsBySlot = (h, userId) => sqlJson(h.stack, `select coalesce(json_object_agg(slot, grams order by slot), '{}') from (
  select s->>'slotId' slot, sum((s->>'requiredGrams')::numeric) grams from shopping_lines l, jsonb_array_elements(l.sources) s
  where l.user_id = '${userId}' and l.deleted_at is null and s->>'requiredGrams' is not null group by 1) t`);
const planLines = (s) => s.lines.filter((l) => l.origin === "plan");
const manualKept = (s) => s.lines.filter((l) => l.origin === "manual" && l.name === MANUAL).length === 1;

async function openShop(page, origin) {
  await page.goto(`${origin}/shop`, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Plan", exact: true }).waitFor({ timeout: 60_000 });
  await sleep(4_000);
}

/** Plan tab: sets the number of people, previews, and accepts. Returns what the preview promised. */
async function planFor(page, people) {
  await tab(page, "Plan");
  await page.getByLabel("People", { exact: true }).fill(String(people));
  return acceptPreview(page);
}
/** Previews the plan as it is set, accepts it, and returns what the preview promised. */
async function acceptPreview(page) {
  await tap(page, "Preview changes", { settle: 500 });
  const preview = page.getByRole("region", { name: "Plan and shopping preview" });
  const accept = page.getByRole("button", { name: "Accept plan and list", exact: true });
  await accept.waitFor({ timeout: 60_000 });
  const text = (await preview.innerText()).replace(/\s+/g, " ");
  await accept.click();
  await sleep(6_000);
  return (/Add \d+\s*Change \d+\s*Remove \d+/.exec(text) ?? ["no counts"])[0];
}

export async function humanA3(h) {
  const { page } = h.phones.human;
  const read = () => shopping(h, h.accounts.H.id);
  let two = null;
  let line = null;
  await h.step(step("A3-H1", "human", "Plan dinner for two", `Shop → Add something else → ${MANUAL} → Add; Plan → People 2 → Preview changes → Accept plan and list`,
    "Nothing is saved before Accept; the list then holds the planned ingredients and the hand-added item"), async () => {
    await openShop(page, h.origin);
    const before = await h.shot(page, "a3-h1-before");
    await page.getByLabel("Add something else").fill(MANUAL);
    await tap(page, "Add", { settle: 3_000 });
    const held = read();
    const counts = await planFor(page, 2);
    two = read();
    // Which foods the week holds depends on the hour it is planned, so the largest known line is taken.
    line = planLines(two).filter((l) => l.need > PACKAGE_GRAMS).sort((a, b) => b.need - a.need)[0] ?? null;
    return { actual: `before Accept ${planLines(held).length} planned line(s); preview ${counts}; saved ${planLines(two).length} planned line(s); ${MANUAL} kept: ${manualKept(two)}; people ${two.periods.map((p) => p.people).join(",")}`,
      pass: planLines(held).length === 0 && planLines(two).length > 0 && manualKept(two) && two.periods.length === 1 && two.periods[0].people === 2,
      persisted: two, before, after: await h.shot(page, "a3-h1-after") };
  });
  await h.step(step("A3-H2", "human", "Scale dinner from two to four", "Plan → People 4 → Preview changes → Accept plan and list",
    "Every known amount doubles, no line is added or lost, the hand-added item stays, still one list"), async () => {
    if (!two || !planLines(two).length) return { actual: "blocked: no list for two people", blocked: true };
    const before = await h.shot(page, "a3-h2-before");
    const counts = await planFor(page, 4);
    const four = read();
    const was = new Map(planLines(two).map((l) => [l.name, l.need]));
    const wrong = planLines(four).filter((l) => (l.need === null ? was.get(l.name) !== null : Math.abs(l.need - 2 * (was.get(l.name) ?? NaN)) > 0.01 || !was.has(l.name)));
    return { actual: `preview ${counts}; ${planLines(four).length} planned line(s), not doubled: ${wrong.map((l) => l.name).join(", ") || "none"}; ${MANUAL} kept: ${manualKept(four)}`,
      pass: wrong.length === 0 && planLines(four).length === planLines(two).length && manualKept(four) && four.periods.length === 1 && four.periods[0].people === 4,
      persisted: four, before, after: await h.shot(page, "a3-h2-after") };
  });
  await h.step(step("A3-H3", "human", "Remove a pantry item", `List → Details → Have already ${STOCK_GRAMS} g → Confirm stock; Pantry → Remove`,
    "The item is in Pantry after confirming and gone after removing, also after a reload"), async () => {
    if (!line) return { actual: "blocked: no planned line above one package", blocked: true };
    await tab(page, "List");
    const details = page.getByRole("button", { name: `Details for ${line.name}`, exact: true });
    if (await details.getAttribute("aria-expanded") !== "true") { await details.click(); await sleep(800); }
    await page.getByLabel("Have already (grams)").first().fill(String(STOCK_GRAMS));
    await tap(page, "Confirm stock", { settle: 3_500 });
    const held = read();
    await tab(page, "Pantry");
    const before = await h.shot(page, "a3-h3-before");
    await tap(page, `Remove ${line.name} from Have already`, { settle: 3_000 });
    await openShop(page, h.origin);
    await tab(page, "Pantry");
    const shown = (await page.getByRole("tabpanel").innerText()).includes(line.name);
    const now = read();
    return { actual: `${line.name}: pantry after confirm ${JSON.stringify(held.pantry)}, after remove ${JSON.stringify(now.pantry)}; still shown after reload: ${shown}`,
      pass: held.pantry.length === 1 && held.pantry[0].grams === STOCK_GRAMS && now.pantry.length === 0 && !shown && manualKept(now),
      persisted: { pantry: now.pantry }, before, after: await h.shot(page, "a3-h3-after") };
  });
  await h.step(step("A3-H4", "human", "Price one package", `Shop mode → tick the line → Currency USD → $${PACKAGE_PRICE}.00 for ${PACKAGE_GRAMS} g → Save → Exit → Budget`,
    "The total buys whole packages and counts only the priced line; unknown prices are named, not guessed"), async () => {
    if (!line) return { actual: "blocked: no planned line above one package", blocked: true };
    await tab(page, "List");
    await tap(page, "Shop", { settle: 2_000 });
    const mode = page.getByRole("dialog", { name: "Shop mode" });
    await mode.getByRole("checkbox", { name: `${line.name}, to buy`, exact: true }).click();
    const price = mode.getByRole("group", { name: `Price for ${line.name}`, exact: true });
    await price.getByRole("textbox", { name: "Currency for this list" }).fill("USD");
    await price.getByRole("button", { name: "Save currency", exact: true }).click();
    await price.getByRole("textbox", { name: "Price (USD)" }).fill(PACKAGE_PRICE.toFixed(2));
    await price.getByRole("textbox", { name: "For", exact: true }).fill(String(PACKAGE_GRAMS));
    await price.getByRole("button", { name: "Save", exact: true }).click();
    await sleep(2_500);
    const before = await h.shot(page, "a3-h4-before");
    await mode.getByRole("button", { name: "Exit", exact: true }).click();
    await openShop(page, h.origin);
    await tab(page, "Budget");
    await sleep(1_500);
    const text = (await page.getByRole("tabpanel").innerText()).replace(/\s+/g, " ");
    const now = read();
    const row = now.lines.find((l) => l.name === line.name);
    const grams = row.buy ?? row.need - (row.stock ?? 0);
    const packs = Math.ceil(grams / PACKAGE_GRAMS);
    const total = `$${(packs * PACKAGE_PRICE).toFixed(2)}`;
    const said = (/Known so far .*?priced/.exec(text) ?? ["no total"])[0];
    return { actual: `${line.name} ${grams} g needs ${packs} package(s) = ${total}; Budget says "${said}"`,
      pass: packs > 1 && said === `Known so far ${total} · 1 of ${now.lines.length} priced`,
      persisted: { prices: now.prices, line: row }, before, after: await h.shot(page, "a3-h4-after") };
  });
  await h.step(step("A3-H5", "human", "Compare stores", `Two saved stores price ${MANUAL} at $6.00 and $4.50; List → Compare stores → Use ${CHEAPER}`,
    "Each store shows a lower bound and how many lines it prices, no store is named cheapest for the whole list, and only the tap assigns a store"), async () => {
    seedStores(h, h.accounts.H.id);
    await openShop(page, h.origin);
    await tab(page, "List");
    await tap(page, "Compare stores", { settle: 1_500 });
    const sheet = page.getByRole("dialog", { name: "Compare stores" });
    await sheet.getByRole("list", { name: "Saved store comparisons" }).waitFor({ timeout: 15_000 });
    const text = (await sheet.innerText()).replace(/\s+/g, " ");
    const before = await h.shot(page, "a3-h5-before");
    const open = read().lines.filter((l) => !l.checked).length;
    const held = assigned(h, h.accounts.H.id);
    await sheet.getByRole("button", { name: `Use ${CHEAPER}`, exact: true }).click();
    await sheet.waitFor({ state: "hidden", timeout: 30_000 });
    await sleep(2_000);
    const after = assigned(h, h.accounts.H.id);
    const bounds = ["At least $6.00", "At least $4.50"].filter((t) => text.includes(t)).length;
    const winner = /is cheapest for all|Cheapest/.test(text);
    return { actual: `${bounds} of 2 lower bounds shown; "No whole-list winner": ${text.includes("No whole-list winner")}; a store named cheapest: ${winner}; lines with a store before the tap ${JSON.stringify(held)}, after ${JSON.stringify(after)}, open lines ${open}`,
      pass: bounds === 2 && text.includes("No whole-list winner") && !winner && Object.keys(held).length === 0
        && Object.keys(after).length === 1 && after[CHEAPER] === open,
      persisted: after, before, after: await h.shot(page, "a3-h5-after") };
  });
  await h.step(step("A3-H6", "human", "Take the list out of the app", "List → Share or copy this list → read the exact text → Share",
    "Nothing leaves before the second tap; the shared text is the text shown and names every line once, the hand-added item included"), async () => {
    await openShop(page, h.origin);
    await tab(page, "List");
    await page.evaluate(() => { window.__sharedText = null; });
    await tap(page, "Share or copy this list", { settle: 1_500 });
    const sheet = page.getByRole("dialog", { name: "Share list" });
    const shown = await sheet.getByLabel("Shared list preview").innerText();
    const early = await page.evaluate(() => window.__sharedText);
    const before = await h.shot(page, "a3-h6-before");
    await sheet.getByRole("button", { name: "Share", exact: true }).click();
    await sleep(1_000);
    const text = (await page.evaluate(() => window.__sharedText)) ?? "";
    const rows = text.split("\n").filter((r) => /^\s*[☐☑✓✔]/u.test(r));
    const lines = read().lines;
    const named = (r, name) => r.replace(/^\s*[☐☑✓✔]\s*/u, "").split(" — ")[0] === name;
    const missing = lines.filter((l) => rows.filter((r) => named(r, l.name)).length !== lines.filter((o) => o.name === l.name).length).map((l) => l.name);
    h.gapNote("The shopping list leaves the app as text only; there is no file export");
    return { actual: `shared before the second tap: ${early !== null}; shared text is the shown text: ${text.trim() === shown.trim()}; ${rows.length} row(s) for ${lines.length} line(s); missing or repeated: ${missing.join(", ") || "none"}`,
      pass: early === null && text.trim() === shown.trim() && lines.length > 0 && rows.length === lines.length && missing.length === 0,
      before, after: await h.shot(page, "a3-h6-after") };
  });
  await h.step(step("A3-H7", "human", "More people at dinner only", "Plan → Breakfast on → Preview changes → Accept plan and list; Different for some meals → Dinner 4 → 5 → Preview changes → Accept plan and list",
    "Dinner's share of every known amount grows by a quarter, no other meal changes, and the list names no tap water and no food as cooked"), async () => {
    await openShop(page, h.origin);
    await tab(page, "Plan");
    const breakfast = page.getByRole("button", { name: "Breakfast", exact: true });
    if (await breakfast.getAttribute("aria-pressed") !== "true") { await breakfast.click(); await acceptPreview(page); }
    const was = gramsBySlot(h, h.accounts.H.id);
    await openShop(page, h.origin);
    await tab(page, "Plan");
    await tap(page, "Different for some meals", { settle: 800 });
    const before = await h.shot(page, "a3-h7-before");
    await page.getByRole("button", { name: "More diners for Dinner", exact: true }).click();
    const counts = await acceptPreview(page);
    const now = gramsBySlot(h, h.accounts.H.id);
    const grown = Object.keys(was).filter((slot) => Math.abs((now[slot] ?? 0) / was[slot] - 1.25) < 0.001);
    const same = Object.keys(was).filter((slot) => Math.abs((now[slot] ?? 0) - was[slot]) < 0.01);
    const saved = sqlJson(h.stack, `select json_agg(json_build_object('people', people, 'meals', meal_people)) from shopping_periods
      where user_id = '${h.accounts.H.id}' and deleted_at is null`);
    const odd = planLines(read()).map((l) => l.name).filter((n) => /^water$|\bcooked\b/i.test(n) && !/^ready[- ]to[- ]eat/i.test(n));
    return { actual: `preview ${counts}; saved ${JSON.stringify(saved)}; grown by a quarter: ${grown.join(", ") || "none"}; unchanged: ${same.join(", ") || "none"}; lines nobody buys: ${odd.join(", ") || "none"}`,
      pass: grown.length === 1 && same.length === Object.keys(was).length - 1 && same.length > 0 && odd.length === 0
        && saved.length === 1 && saved[0].people === 4 && JSON.stringify(saved[0].meals) === '{"dinner":5}' && manualKept(read()),
      persisted: { period: saved, grams: now }, before, after: await h.shot(page, "a3-h7-after") };
  });
}

/** The last human step of A2. It runs after A3 because the only pin control is on an accepted list. */
export async function humanPinned(h, swapTo) {
  const { page } = h.phones.human;
  const read = () => shopping(h, h.accounts.H.id);
  const meals = async (button, count) => {
    await openSettings(page, h.origin);
    await tap(page, button, { settle: 800 });
    await tap(page, `Change to ${count} meals`, { settle: 2_000 });
  };
  await h.step({ ...step("A2-H5", "human", "Pinned foods kept", `Shop → Details → Keep this ingredient in my plan; Meals per day 5 → 4; Meal 3 → ${swapTo}; Plan → Preview changes → Accept plan and list`,
    "The pinned ingredient is still in the plan and still pinned after the meal count and one dish changed"), case: "A2" }, async () => {
    // A line ticked in A3 sits under "In cart", without its details.
    const line = planLines(read()).find((l) => l.need > 0 && !l.checked && l.name !== "water");
    if (!line) return { actual: "blocked: no open planned line with an amount", blocked: true };
    await openShop(page, h.origin);
    await tab(page, "List");
    const details = page.getByRole("button", { name: `Details for ${line.name}`, exact: true });
    if (await details.getAttribute("aria-expanded") !== "true") { await details.click(); await sleep(800); }
    await page.getByRole("checkbox", { name: "Keep this ingredient in my plan" }).first().click();
    await sleep(2_500);
    const pinned = read().lines.filter((l) => l.pinned).map((l) => l.name);
    const before = await h.shot(page, "a2-h5-before");
    await meals("Fewer meals", 4);
    await todayFacts(page, h.origin);
    await planRecipe(page, swapTo, "Meal 3");
    await openShop(page, h.origin);
    const counts = await planFor(page, 4);
    const now = read();
    const kept = now.lines.find((l) => l.name === line.name) ?? null;
    const after = await h.shot(page, "a2-h5-after");
    await meals("More meals", 5);
    return { actual: `pinned ${pinned.join(", ") || "nothing"}; preview ${counts}; afterwards ${line.name}: ${kept ? `${kept.need} g, pinned ${kept.pinned}` : "not on the list"}`,
      pass: pinned.length === 1 && pinned[0] === line.name && Boolean(kept?.pinned) && kept.need > 0, persisted: now, before, after };
  });
}

export async function agentA3(h) {
  const mcp = h.mcp;
  const G = h.accounts.G;
  const read = () => shopping(h, G.id);
  let period = null;
  await h.step(step("A3-G1", "agent", "Read the list", "The account accepts a plan for two in the app; then list_shopping_lists → get_shopping_list",
    "The agent reads the same lines and amounts the app saved"), async () => {
    const { page } = h.phones.agent;
    await openShop(page, h.origin);
    await planFor(page, 2);
    const saved = read();
    const lists = await mcp.call("list_shopping_lists");
    period = lists.payload?.periods?.[0]?.id ?? null;
    const got = await mcp.call("get_shopping_list", { periodId: period });
    const key = (name, need) => `${name}=${need ?? "unknown"}`;
    const theirs = (got.payload?.lines ?? []).map((l) => key(l.name, l.needGrams)).sort();
    const ours = saved.lines.map((l) => key(l.name, l.need)).sort();
    return { actual: `list_shopping_lists ${lists.status} (${lists.payload?.periods?.length ?? 0}); get_shopping_list ${got.status}, ${theirs.length} line(s), saved ${ours.length}`,
      pass: ours.length > 0 && JSON.stringify(theirs) === JSON.stringify(ours), persisted: saved };
  });
  await h.step(step("A3-G2", "agent", "Add a manual item, then retry", `add_shopping_item {name: ${MANUAL}, requestId R} twice`,
    "One line, the planned lines unchanged"), async () => {
    const before = planLines(read());
    const args = { periodId: period, name: MANUAL, requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-add") };
    const one = await mcp.call("add_shopping_item", args);
    const two = await mcp.call("add_shopping_item", args);
    const now = read();
    return { actual: `first ${one.status}, retry ${two.status}, same line: ${Boolean(one.payload?.line?.id) && one.payload.line.id === two.payload?.line?.id}; ${MANUAL} once: ${manualKept(now)}`,
      pass: Boolean(one.payload?.line?.id) && one.payload.line.id === two.payload?.line?.id && manualKept(now) && JSON.stringify(planLines(now)) === JSON.stringify(before),
      persisted: now };
  });
  await h.step(step("A3-G3", "agent", "Check the item off with an old revision", "set_shopping_checked with the current revision, then again with the old one and a new requestId",
    "The first is saved; the second is refused and changes nothing"), async () => {
    const got = await mcp.call("get_shopping_list", { periodId: period });
    const item = got.payload?.lines?.find((l) => l.name === MANUAL);
    const base = { periodId: period, lineId: item?.id, expectedRevision: item?.rev ?? item?.revision };
    const first = await mcp.call("set_shopping_checked", { ...base, checked: true, requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-check") });
    const stale = await mcp.call("set_shopping_checked", { ...base, checked: false, requestId: requestIdFor(`${h.seed}:${h.run}`, "a3-stale") });
    const checked = read().lines.find((l) => l.name === MANUAL)?.checked;
    const refusal = stale.payload?.error?.code ?? stale.payload?.error ?? stale.payload?.text ?? null;
    return { actual: `first checked: ${first.payload?.line?.checked}; old revision → ${JSON.stringify(refusal)?.slice(0, 160)}; saved checked: ${checked}`,
      pass: first.payload?.line?.checked === true && !stale.payload?.line && checked === true, persisted: { checked } };
  });
  for (const [id, title, intent] of [["A3-G4", "Scale dinner from two to four", "build or scale a shopping list"],
    ["A3-G5", "Remove a pantry item", "remove a pantry item"], ["A3-G6", "Compare stores", "compare stores"]]) {
    await h.step(step(id, "agent", title, "(no call: no tool)", "Agent can do what the person did"), async () => (
      missingIntents(h.toolNames).includes(intent)
        ? { actual: `tools/list has no tool to ${intent}`, gap: true }
        : { actual: `a tool for "${intent}" exists; this replay does not call it yet`, blocked: true }));
  }
}
