/** Journeys A1, A2, A6: human UI path paired with scoped MCP agent path. */
import {
  btn, calendarExport, collapse, createTokenInSettings, goto, markEaten, onboard, openSettings, planRecipe,
  revokeTokenInSettings, role, settingsStatus, signIn, signOut, signUp, skipOnboarding, swapOptions, syncLine,
  tap, todayFacts, txt, undoEaten, withPreviewWatch, ZONE, } from "./jados-journey.ui.mjs";
import { McpClient, missingIntents, missingToolSteps, mintToken, requestIdFor, revokeToken, todaySummary }
  from "./jados-journey.agent.mjs";
const RECIPE_A = "Black bean and pepper rice bowls", RECIPE_C = "Beef and tomato vegetable stew";
export const RECIPE_B = "Banana yogurt overnight oats";
const NL_GAP = "agent NL path blocked: no local model (spend not authorized); data-terms gate unset here";
const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k]]));
export async function seedAgentAccount(h) {
  const { page } = h.phones.agent; await signUp(page, h.origin, h.accounts.G.email); await onboard(page, h.origin);
  await tap(page, "Skip for now", { settle: 2_500 });
  h.accounts.G.id = h.userId(h.accounts.G.email); await todayFacts(page, h.origin); }
export async function humanA1(h) {
  const { page } = h.phones.human, H = h.accounts.H; let fresh = null;
  await h.s("A1-H1", "Start fresh", "Sign-in → Create account → onboarding (3 meals)", "Account created; plan saved", async () => {
    const before = await h.shot(page, "a1-h1-before", `${h.origin}/sign-in`);
    const signed = await signUp(page, h.origin, H.email), plan = await onboard(page, h.origin);
    H.id = h.userId(H.email); fresh = h.snap(H.id);
    if (signed.promisesCode && !signed.hasCode) h.finding("sign-up mail has a link only; the page promises 'a link and a code'");
    return { actual: `${signed.landed}; code=${signed.hasCode}; plan ${plan.kcal.join(", ")}; meals ${plan.meals}`,
      pass: signed.landed.startsWith("/onboarding") && fresh.targets.length === 1 && fresh.settings?.meals_per_day === 3,
      persisted: pick(fresh, ["targets", "settings"]), before, after: await h.shot(page, "a1-h1-after") }; });
  await h.s("A1-H2", "Skip an optional permission", "Connect a device → Skip for now", "Today opens; nothing connected", async () => {
    const before = await h.shot(page, "a1-h2-before"); await tap(page, "Skip for now", { settle: 2_500 });
    const facts = await todayFacts(page, h.origin), snap = h.snap(H.id);
    const conn = snap.health_sources.filter((s) => s.kind !== "manual" && !s.revoked);
    return { actual: `${new URL(page.url()).pathname}; slots ${facts.slots.length}; sources ${JSON.stringify(snap.health_sources)}`,
      pass: facts.slots.length === 3 && !conn.length, persisted: { health_sources: snap.health_sources },
      afterReload: { slots: facts.slots.length }, before, after: await h.shot(page, "a1-h2-after") }; });
  await h.s("A1-H3", "No inherited meals or history", "Read Today after reload", "No meals, 0 kcal, no rows", async () => {
    const f = await todayFacts(page, h.origin), s = h.snap(H.id);
    return { actual: `planned=${f.planned.length} eaten=${f.eaten.length} kcal=${f.kcalLogged} sel=${s.selections.length}`,
      pass: !f.planned.length && !f.eaten.length && f.kcalLogged === 0 && !s.selections.length && !s.log_entries,
      persisted: pick(s, ["selections", "plan_days", "log_entries"]), afterReload: f, after: await h.shot(page, "a1-h3-after") }; });
  h.compare("A1", "fresh account, human vs agent seed", fresh, h.snap(h.accounts.G.id));
  await h.s("A1-H4", "Make private history", `Plan ${RECIPE_A} in Meal 2`, "Meal 2 shows recipe; one selection", async () => {
    const before = await h.shot(page, "a1-h4-before"); await planRecipe(page, RECIPE_A, "Meal 2");
    const f = await todayFacts(page, h.origin), s = h.snap(H.id);
    return { actual: `${f.titles.join(" / ")}; sel=${s.selections.length}`,
      pass: f.titles.includes(RECIPE_A) && s.selections.length === 1,
      persisted: { selections: s.selections }, afterReload: f, before, after: await h.shot(page, "a1-h4-after") }; });
  await h.s("A1-H5", "Switch profile", "Sign out → second profile → skip onboarding", "No first-profile data", async () => {
    const before = await h.shot(page, "a1-h5-before", `${h.origin}/settings`);
    const out = await signOut(page, h.origin), signed = await signUp(page, h.origin, h.accounts.P.email);
    h.accounts.P.id = h.userId(h.accounts.P.email); const skipped = await skipOnboarding(page), f = await todayFacts(page, h.origin);
    const leaked = (await txt(page)).includes(RECIPE_A), s = h.snap(h.accounts.P.id);
    h.tokens.P = await mintToken(page, h.origin, h.accounts.P.id, "a1-profile-b", ["read"]);
    return { actual: `out=${out} ${signed.landed} skip=${skipped} leak=${leaked} planned=${f.planned.length} tgt=${s.targets.length}`,
      pass: !leaked && !f.planned.length && f.kcalLogged === 0 && !s.targets.length && !s.selections.length,
      persisted: pick(s, ["targets", "selections"]), afterReload: f, before, after: await h.shot(page, "a1-h5-after") }; });
  for (const [id, where, path] of [["A1-H6", "Today", "/"], ["A1-H7", "Profile", "/settings"]])
    await h.s(id, `Missing targets offer setup on ${where}`, `Open ${where}`, `${where} offers setup`, async () => {
      await goto(page, `${h.origin}${path}`); await page.waitForTimeout(5_000);
      const re = /finish (your )?profile|set up (your )?(profile|targets)|set my goal/i;
      const offers = await btn(page, re).count() + await role(page, "link", re).count();
      return { actual: `offers=${offers}`, pass: offers > 0, after: await h.shot(page, `${id.toLowerCase()}-after`) }; });
  await h.s("A1-H8", "Return to the first profile", "Sign out → sign in → Today", "First profile restored", async () => {
    await signOut(page, h.origin); const landed = await signIn(page, h.origin, H.email);
    const f = await todayFacts(page, h.origin), s = h.snap(H.id);
    return { actual: `${landed}; ${f.titles.join(" / ") || "none"}; targets=${s.targets.length}`,
      pass: f.titles.includes(RECIPE_A) && s.targets.length === 1, afterReload: f,
      persisted: pick(s, ["selections", "targets"]), after: await h.shot(page, "a1-h8-after") }; }); }
export async function agentA1(h) {
  const G = h.accounts.G;
  h.tokens.G = await mintToken(h.phones.agent.page, h.origin, G.id, "a-lane-agent",
    ["read", "log:write", "shopping:read", "shopping:write"]);
  const mcp = h.mcp = new McpClient(h.origin, h.tokens.G.raw);
  await h.s("A1-G1", "Start fresh (read)", "mint token → tools/list → get_today", "Ready with own target", async () => {
    const tools = await mcp.tools(); h.toolNames = tools.names;
    missingIntents(tools.names).forEach((i) => h.gapNote(`MCP has no tool to ${i}`));
    const today = await mcp.call("get_today"), s = todaySummary(today.payload);
    return { actual: `tools=${tools.status}(${tools.names.length}); today=${today.status} ${JSON.stringify(s)}`,
      pass: tools.status === 200 && s.status === "ready" && s.hasTarget && s.meals === 0 && s.waterCups === 0, persisted: s }; });
  await h.gap("A1-G2", "Skip an optional permission", "(no tool)", "Agent can see/skip permission",
    "no MCP tool connects or skips a health permission");
  await h.s("A1-G3", "Switch profile", "get_today w/ second token, then first", "needs_profile, then ready", async () => {
    const a = todaySummary((await new McpClient(h.origin, h.tokens.P.raw).call("get_today")).payload);
    const b = todaySummary((await mcp.call("get_today")).payload);
    h.gapNote("MCP has no profile switch: each token is bound to one account, so an agent switches by holding another token");
    return { actual: `2nd=${JSON.stringify(a)}; 1st=${JSON.stringify(b)}`,
      pass: a.status === "needs_profile" && !a.hasTarget && a.meals === 0 && b.status === "ready", persisted: { second: a, first: b } };
  }); await h.gap("A1-G4", "Natural-language setup through Dash", "(no model)", "Ask Dash in words", NL_GAP);
  h.compare("A1", "after A1, human vs agent (token rows left out)", h.snap(h.accounts.H.id), h.snap(G.id), ["tokens"]); }
export async function seedA2(h) {
  await todayFacts(h.phones.agent.page, h.origin); await planRecipe(h.phones.agent.page, RECIPE_A, "Meal 2");
  for (const ph of [h.phones.human, h.phones.agent]) { await todayFacts(ph.page, h.origin); await markEaten(ph.page, "Meal 2"); }
  h.compare("A2", "A2 seed (Meal 2 planned and eaten), human vs agent", h.snap(h.accounts.H.id), h.snap(h.accounts.G.id), ["tokens"]); }
export async function humanA2(h) {
  const { page } = h.phones.human, H = h.accounts.H;
  await h.s("A2-H1", "Change three daily meals to five", "Settings → More meals ×2 → Change to 5 meals",
    "Preview shown; Meal 2 kept", async () => {
    await openSettings(page, h.origin); const before = await h.shot(page, "a2-h1-before");
    const preview = await withPreviewWatch(page, async () => {
      await tap(page, "More meals", { settle: 800 }); await tap(page, "More meals", { settle: 800 }); });
    const held = h.snap(H.id).settings.meals_per_day, status = await settingsStatus(page, "Meals per day");
    await tap(page, "Change to 5 meals", { settle: 2_000 }); const after = await h.shot(page, "a2-h1-after");
    const f = await todayFacts(page, h.origin), s = h.snap(H.id);
    return { actual: `preview=${preview ?? "none"} held=${held} "${status}" slots=${f.slots.length} now=${s.settings.meals_per_day}`,
      pass: Boolean(preview) && held === 3 && s.settings.meals_per_day === 5 && f.slots.length === 5 && f.eaten.includes("Meal 2"),
      persisted: pick(s, ["settings", "selections", "consumed"]), afterReload: f, before, after }; });
  await h.s("A2-H2", "Swap one dish", `Plan ${RECIPE_B}; Swap Meal 3`, "Swap offers alternatives", async () => {
    await todayFacts(page, h.origin); await planRecipe(page, RECIPE_B, "Meal 3");
    const before = await h.shot(page, "a2-h2-before"), swap = await swapOptions(page, "Meal 3");
    const after = await h.shot(page, "a2-h2-after");
    await btn(role(page, "region", "Swap Meal 3"), "Close").click({ timeout: 3_000 }).catch(() => {});
    return { actual: `options=${swap.options.length} "${swap.status ?? "—"}"`,
      pass: swap.options.length > 0, persisted: pick(h.snap(H.id), ["selections", "food_marks", "saved_meals"]), before, after }; });
  await h.s("A2-H3", "Replace the dish another way", `Put ${RECIPE_C} in Meal 3`, "Meal 3 taken; replaced once", async () => {
    await todayFacts(page, h.origin); let before = null;
    const label = await planRecipe(page, RECIPE_C, "Meal 3", async () => { before = await h.shot(page, "a2-h3-before"); });
    const f = await todayFacts(page, h.origin), s = h.snap(H.id);
    const perSlot = new Set(s.selections.map((x) => `${x.local_date}/${x.slot_id}`)).size === s.selections.length;
    if (/Empty/i.test(label)) h.finding(`meal picker labels the already planned slot "${label}"`);
    return { actual: `label="${label}"; titles=${f.titles.join(" / ")}; perSlot=${perSlot}`,
      pass: f.titles.includes(RECIPE_C) && !f.titles.includes(RECIPE_B) && f.eaten.includes("Meal 2")
        && perSlot && !/Empty/i.test(label),
      persisted: { selections: s.selections }, afterReload: f, before, after: await h.shot(page, "a2-h3-after") }; });
  await h.s("A2-H4", "Log, then undo", "Log Meal 3 → Undo", "Meal 3 reverted; Meal 2 kept", async () => {
    const start = await todayFacts(page, h.origin); await markEaten(page, "Meal 3");
    const mid = await todayFacts(page, h.origin, { reload: false }), before = await h.shot(page, "a2-h4-before");
    await undoEaten(page, "Meal 3"); const f = await todayFacts(page, h.origin), s = h.snap(H.id);
    return { actual: `kcal ${start.kcalLogged}→${mid.kcalLogged}→${f.kcalLogged}; eaten=${f.eaten.join(",")}; logs=${s.log_entries}`,
      pass: mid.eaten.includes("Meal 3") && !f.eaten.includes("Meal 3") && f.eaten.includes("Meal 2")
        && f.kcalLogged === start.kcalLogged && s.log_entries === 0,
      persisted: pick(s, ["plan_days", "consumed", "consumed_requests", "undo_requests"]),
      afterReload: f, before, after: await h.shot(page, "a2-h4-after") }; }); }
export async function agentA2(h) {
  await h.s("A2-G1", "Read the seeded day", "get_today", "Sees Meal 2 eaten and energy", async () => {
    const s = todaySummary((await h.mcp.call("get_today")).payload), ui = await todayFacts(h.phones.agent.page, h.origin);
    return { actual: `get_today=${JSON.stringify(s)}; ui=${ui.eaten.join(",")}/${ui.kcalLogged}`,
      pass: s.meals >= 1 || (typeof s.kcal === "number" && s.kcal > 0), persisted: s, afterReload: pick(ui, ["eaten", "kcalLogged"]) };
  });
  await missingToolSteps(h, [["A2-G2", "Change three daily meals to five", "change meals per day"],
    ["A2-G3", "Preview affected dates", "preview affected dates"], ["A2-G4", "Swap one dish", "swap a dish"],
    ["A2-G5", "Log, then undo", "log a meal"]]);
  await h.s("A2-G6", "Ask Dash in words", 'Ask JADOS → "Change my day to 5 meals"', "Proposes change w/ dates", async () => {
    const { page } = h.phones.agent; await btn(page, "Ask JADOS").last().click(); await page.waitForTimeout(1_000);
    const box = role(page, "searchbox", "Ask JADOS");
    await box.fill("Change my day to 5 meals"); h.coachTurns += 1; await box.press("Enter"); await page.waitForTimeout(12_000);
    const alert = collapse((await role(page, "dialog", "Chat with JADOS").getByRole("alert").allInnerTexts().catch(() => [])).join(" "));
    if (alert) h.finding(`Dash, refused by the data-terms gate: "${alert.slice(0, 160)}"`);
    return { actual: `${NL_GAP}; alert="${alert.slice(0, 200) || "none"}"`, gap: true,
      after: await h.shot(page, "a2-g6-after"), persisted: { meals_per_day: h.snap(h.accounts.G.id).settings.meals_per_day } }; });
  h.compare("A2", "after A2, human vs agent (token rows left out)", h.snap(h.accounts.H.id), h.snap(h.accounts.G.id), ["tokens"]); }
export async function humanA6(h) {
  const { page } = h.phones.human, H = h.accounts.H; let raw = null;
  await h.s("A6-H1", "Change a setting", "Settings → Shift the day later", "Shift saved across reload", async () => {
    await openSettings(page, h.origin); const before = await h.shot(page, "a6-h1-before");
    await tap(page, "Shift the day later", { settle: 2_500 });
    const lbl = () => page.getByText(/^(On schedule|\d+ minutes (earlier|later))$/).first().innerText();
    const status = await lbl(); await openSettings(page, h.origin); const s = h.snap(H.id);
    return { actual: `"${status}"; shift=${s.settings.shift_minutes}`, pass: s.settings.shift_minutes > 0,
      persisted: { settings: s.settings }, afterReload: await lbl(), before, after: await h.shot(page, "a6-h1-after") }; });
  await h.s("A6-H2", "Timezone confirmed", "Read Settings zone", `${ZONE} saved and shown`, async () => {
    const s = h.snap(H.id), shown = (await txt(page)).includes(ZONE);
    return { actual: `zone=${s.settings.time_zone} shown=${shown}`,
      pass: s.settings.time_zone === ZONE && shown, persisted: { time_zone: s.settings.time_zone },
      after: await h.shot(page, "a6-h2-after") }; });
  await h.s("A6-H3", "Schedule a reminder", "Add to Calendar ×2", "Scheduled; no duplicate", async () => {
    const before = await h.shot(page, "a6-h3-before"); const first = await calendarExport(page), second = await calendarExport(page);
    const stable = first.uids.length > 0 && JSON.stringify(first.uids) === JSON.stringify(second.uids);
    h.gapNote("No server-side reminder exists: Calendar reminders is a one-way .ics export, with no stored schedule to confirm or cancel");
    return { actual: `file=${first.file} ev=${first.events} alarms=${first.alarms ?? 0} stable=${stable}`,
      gap: true, persisted: { first: pick(first, ["events", "zones", "starts"]), stable },
      before, after: await h.shot(page, "a6-h3-after") }; });
  await h.s("A6-H4", "Revoke a permission", "New token → Revoke → Revoke now", "Token marked revoked", async () => {
    raw = await createTokenInSettings(page, "a6-human"); const before = await h.shot(page, "a6-h4-before");
    const text = await revokeTokenInSettings(page), s = h.snap(H.id);
    return { actual: `tokens=${JSON.stringify(s.tokens)} "${text.slice(0, 120)}"`,
      pass: s.tokens.revoked === 1 && s.tokens.active === 0, persisted: { tokens: s.tokens },
      before, after: await h.shot(page, "a6-h4-after") }; });
  await h.s("A6-H5", "Retry after revoke", "get_today w/ revoked token → Sync now", "401; sync matches server", async () => {
    const res = await new McpClient(h.origin, raw).call("get_today"); await tap(page, "Sync now", { settle: 3_000 });
    const status = await syncLine(page), saved = h.snap(H.id).settings.shift_minutes;
    return { actual: `status=${res.status}; sync="${status}"; shift=${saved}`,
      pass: res.status === 401 && /Everything is sent/.test(status) && saved > 0,
      persisted: { tokens: h.snap(H.id).tokens }, after: await h.shot(page, "a6-h5-after") }; }); }
export async function agentA6(h) {
  const G = h.accounts.G, mcp = h.mcp, requestId = requestIdFor(h.seed, "a6-water");
  await h.gap("A6-G1", "Change a setting", "(no tool)", "Change same setting", "tools/list has no tool to change a setting");
  await h.s("A6-G2", "Timezone confirmed", "get_today", `Names ${ZONE}`, async () => {
    const s = todaySummary((await mcp.call("get_today")).payload);
    return { actual: `zone ${s.zone}`, pass: s.zone === ZONE, persisted: { zone: s.zone } }; });
  await h.gap("A6-G3", "Schedule a reminder", "(no tool)", "Schedule reminder", "tools/list has no tool to schedule a reminder");
  await h.s("A6-G4", "Write, then retry the same write", "log_water ×2 (same requestId)", "applied, duplicate; 1 row", async () => {
    const one = await mcp.call("log_water", { date: h.anchor, cups: 2, requestId });
    const two = await mcp.call("log_water", { date: h.anchor, cups: 2, requestId }), s = h.snap(G.id);
    return { actual: `${one.payload?.status ?? one.status}/${two.payload?.status ?? two.status}; water=${JSON.stringify(s.water)}`,
      pass: one.payload?.status === "applied" && two.payload?.status === "duplicate" && s.water.length === 1,
      persisted: { water: s.water } }; });
  await h.s("A6-G5", "Revoke a permission", "DELETE /api/connectors/tokens/{id}", "204; revoked", async () => {
    const st = await revokeToken(h.phones.agent.page, h.origin, G.id, h.tokens.G.id), s = h.snap(G.id);
    return { actual: `DELETE=${st}; tokens=${JSON.stringify(s.tokens)}`,
      pass: st === 204 && s.tokens.active === 0, persisted: { tokens: s.tokens } }; });
  await h.s("A6-G6", "Retry after revoke", "log_water w/ revoked token", "401; unchanged", async () => {
    const res = await mcp.call("log_water", { date: h.anchor, cups: 3, requestId: requestIdFor(h.seed, "a6-water-after-revoke") });
    const s = h.snap(G.id);
    return { actual: `${res.status} ${res.error ?? ""}; water=${JSON.stringify(s.water)}`,
      pass: res.status === 401 && s.water.length === 1 && s.water[0].cups === 2, persisted: { water: s.water } }; });
  h.compare("A6", "after A6, human vs agent", h.snap(h.accounts.H.id), h.snap(G.id)); }
