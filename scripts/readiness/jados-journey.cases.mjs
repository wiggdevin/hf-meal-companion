/**
 * Journeys A1, A2 and A6 (plan "01 · Audit and repair"), each driven once by a person through the
 * UI and once by an agent through the scoped MCP path, from the same seeded state.
 */
import {
  calendarExport, createTokenInSettings, markEaten, onboard, openSettings, planRecipe, revokeTokenInSettings,
  settingsStatus, signIn, signOut, signUp, skipOnboarding, swapOptions, syncLine, tap, todayFacts, undoEaten, withPreviewWatch, ZONE,
} from "./jados-journey.ui.mjs";
import { McpClient, missingIntents, mintToken, requestIdFor, revokeToken, todaySummary } from "./jados-journey.agent.mjs";

const RECIPE_A = "Black bean and pepper rice bowls";
const RECIPE_B = "Banana yogurt overnight oats";
const RECIPE_C = "Beef and tomato vegetable stew";
/** Two gates: the data-terms flag (lib/ai/attestation.ts) is off here, and the model behind it needs a paid key. */
const NL_GAP = "agent NL path blocked: no local model (spend not authorized); the server stops first at its provider data-terms gate, which is unset here";

const pick = (row, keys) => Object.fromEntries(keys.map((key) => [key, row[key]]));
const A = (id, path, title, input, expected) => ({ case: id.slice(0, 2), path, id, title, input, expected });

/** Seeds the agent's account through the same UI a person uses: sign-up, onboarding, skip. */
export async function seedAgentAccount(h) {
  const { page } = h.phones.agent;
  await signUp(page, h.origin, h.accounts.G.email);
  await onboard(page, h.origin);
  await tap(page, "Skip for now", { settle: 2_500 });
  h.accounts.G.id = h.userId(h.accounts.G.email);
  await todayFacts(page, h.origin);
}

export async function humanA1(h) {
  const { page } = h.phones.human;
  const H = h.accounts.H;
  let fresh = null;
  await h.step(A("A1-H1", "human", "Start fresh", "Sign-in → New here? Create an account → email → Create account → mail link → onboarding (5'6\", 1990, Female, 150 lb, Light, Tue, no conditions, Maintain, 3 meals) → Use this plan",
    "Account created by email link; plan saved with its own targets"), async () => {
    const before = await h.shot(page, "a1-h1-before", `${h.origin}/sign-in`);
    const signed = await signUp(page, h.origin, H.email);
    const plan = await onboard(page, h.origin);
    H.id = h.userId(H.email);
    const snap = h.snap(H.id);
    fresh = snap;
    if (signed.promisesCode && !signed.hasCode) h.finding("sign-up mail has a link only; the page promises 'a link and a code'");
    return { actual: `landed ${signed.landed}; mail code: ${signed.hasCode ? "yes" : "no"}; plan ${plan.kcal.join(", ")}; meals ${plan.meals}`,
      pass: signed.landed.startsWith("/onboarding") && snap.targets.length === 1 && snap.settings?.meals_per_day === 3,
      persisted: { targets: snap.targets, settings: snap.settings }, before, after: await h.shot(page, "a1-h1-after") };
  });
  await h.step(A("A1-H2", "human", "Skip an optional permission", "Plan saved → Connect a device (Apple Health) → Skip for now",
    "Today opens; nothing is connected; no false 'connected' state"), async () => {
    const before = await h.shot(page, "a1-h2-before");
    await tap(page, "Skip for now", { settle: 2_500 });
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    const connected = snap.health_sources.filter((s) => s.kind !== "manual" && !s.revoked);
    return { actual: `on ${new URL(page.url()).pathname}; slots ${facts.slots.length}; health sources ${JSON.stringify(snap.health_sources)}`,
      pass: facts.slots.length === 3 && connected.length === 0, persisted: { health_sources: snap.health_sources },
      afterReload: { slots: facts.slots.length }, before, after: await h.shot(page, "a1-h2-after") };
  });
  await h.step(A("A1-H3", "human", "No inherited meals or history", "Read Today after reload",
    "No planned or eaten meals, 0 kcal logged, no plan rows"), async () => {
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    return { actual: `planned ${facts.planned.length}, eaten ${facts.eaten.length}, kcal logged ${facts.kcalLogged}, selections ${snap.selections.length}, log rows ${snap.log_entries}`,
      pass: facts.planned.length === 0 && facts.eaten.length === 0 && facts.kcalLogged === 0 && snap.selections.length === 0 && snap.log_entries === 0,
      persisted: { selections: snap.selections, plan_days: snap.plan_days, log_entries: snap.log_entries }, afterReload: facts,
      after: await h.shot(page, "a1-h3-after") };
  });
  h.compare("A1", "fresh account, human vs agent seed", fresh, h.snap(h.accounts.G.id));
  await h.step(A("A1-H4", "human", "Make private history", `Meal 2 → Plan → ${RECIPE_A} → Put it in a meal → Meal 2 → Put in Meal 2, today`,
    "Meal 2 shows the recipe; one selection row"), async () => {
    const before = await h.shot(page, "a1-h4-before");
    await planRecipe(page, RECIPE_A, "Meal 2");
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    return { actual: `titles ${facts.titles.join(" / ")}; selections ${snap.selections.length}`,
      pass: facts.titles.includes(RECIPE_A) && snap.selections.length === 1, persisted: { selections: snap.selections },
      afterReload: facts, before, after: await h.shot(page, "a1-h4-after") };
  });
  await h.step(A("A1-H5", "human", "Switch profile", "Settings → Sign out → New here? Create an account (second synthetic profile) → mail link → Get started → Set my goal → Skip for now",
    "Second profile sees none of the first profile's meals, history or targets"), async () => {
    const before = await h.shot(page, "a1-h5-before", `${h.origin}/settings`);
    const out = await signOut(page, h.origin);
    const signed = await signUp(page, h.origin, h.accounts.P.email);
    h.accounts.P.id = h.userId(h.accounts.P.email);
    const skipped = await skipOnboarding(page);
    const facts = await todayFacts(page, h.origin);
    const leaked = (await page.locator("body").innerText()).includes(RECIPE_A);
    const snap = h.snap(h.accounts.P.id);
    // The agent half of A1 reads this profile with its own token, minted with its own session.
    h.tokens.P = await mintToken(page, h.origin, h.accounts.P.id, "a1-profile-b", ["read"]);
    return { actual: `signed out to ${out}; landed ${signed.landed}; skip opens ${skipped}; first profile's recipe visible: ${leaked}; planned ${facts.planned.length}; kcal logged ${facts.kcalLogged}; target rows ${snap.targets.length}`,
      pass: !leaked && facts.planned.length === 0 && facts.kcalLogged === 0 && snap.targets.length === 0 && snap.selections.length === 0,
      persisted: { targets: snap.targets, selections: snap.selections }, afterReload: facts, before, after: await h.shot(page, "a1-h5-after") };
  });
  for (const [id, where, path] of [["A1-H6", "Today", "/"], ["A1-H7", "Profile", "/settings"]]) {
    await h.step(A(id, "human", `Missing targets offer setup on ${where}`, `Open ${where} as the second profile`,
      `${where} says the targets are missing and offers setup`), async () => {
      await page.goto(`${h.origin}${path}`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(5_000);
      const offers = await page.getByRole("button", { name: /finish (your )?profile|set up (your )?(profile|targets)|set my goal/i }).count()
        + await page.getByRole("link", { name: /finish (your )?profile|set up (your )?(profile|targets)|set my goal/i }).count();
      return { actual: `setup offers on ${where}: ${offers}`, pass: offers > 0, after: await h.shot(page, `${id.toLowerCase()}-after`) };
    });
  }
  await h.step(A("A1-H8", "human", "Return to the first profile", "Settings → Sign out → Send me a sign-in link (first email) → mail link → Today",
    "First profile's Meal 2 plan and targets are back after reload"), async () => {
    await signOut(page, h.origin);
    const landed = await signIn(page, h.origin, H.email);
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    return { actual: `landed ${landed}; titles ${facts.titles.join(" / ") || "none"}; targets ${snap.targets.length}`,
      pass: facts.titles.includes(RECIPE_A) && snap.targets.length === 1, afterReload: facts,
      persisted: { selections: snap.selections, targets: snap.targets }, after: await h.shot(page, "a1-h8-after") };
  });
}

export async function agentA1(h) {
  const G = h.accounts.G;
  h.tokens.G = await mintToken(h.phones.agent.page, h.origin, G.id, "a-lane-agent",
    ["read", "log:write", "shopping:read", "shopping:write"]);
  const mcp = new McpClient(h.origin, h.tokens.G.raw);
  h.mcp = mcp;
  await h.step(A("A1-G1", "agent", "Start fresh (read)", "POST /api/connectors/tokens (member session) → MCP tools/list → get_today",
    "Token works; get_today is ready with the account's own target, no meals, no water"), async () => {
    const tools = await mcp.tools();
    h.toolNames = tools.names;
    for (const intent of missingIntents(tools.names)) h.gapNote(`MCP has no tool to ${intent}`);
    const today = await mcp.call("get_today");
    const s = todaySummary(today.payload);
    return { actual: `tools/list ${tools.status} (${tools.names.length} tools); get_today ${today.status} ${JSON.stringify(s)}`,
      pass: tools.status === 200 && s.status === "ready" && s.hasTarget && s.meals === 0 && s.waterCups === 0, persisted: s };
  });
  await h.step(A("A1-G2", "agent", "Skip an optional permission", "(no call: no health-connect or permission tool)",
    "Agent can see or skip the optional permission"), async () => ({ actual: "no MCP tool connects or skips a health permission", gap: true }));
  await h.step(A("A1-G3", "agent", "Switch profile", "get_today with the second profile's own token, then with the first token again",
    "Second profile: needs_profile, no invented target, no first-profile data; first profile unchanged"), async () => {
    const other = await new McpClient(h.origin, h.tokens.P.raw).call("get_today");
    const again = await mcp.call("get_today");
    const a = todaySummary(other.payload);
    const b = todaySummary(again.payload);
    h.gapNote("MCP has no profile switch: each token is bound to one account, so an agent switches by holding another token");
    return { actual: `second profile ${JSON.stringify(a)}; first again ${JSON.stringify(b)}`,
      pass: a.status === "needs_profile" && !a.hasTarget && a.meals === 0 && b.status === "ready", persisted: { second: a, first: b } };
  });
  await h.step(A("A1-G4", "agent", "Natural-language setup through Dash", "(not sent: free text needs a paid model or intent read)",
    "Agent can ask Dash in words"), async () => ({ actual: NL_GAP, gap: true }));
  h.compare("A1", "after A1, human vs agent (token rows left out: only the agent holds one)", h.snap(h.accounts.H.id), h.snap(G.id), ["tokens"]);
}

/** Gives the agent's account the same Meal 2 plan the person made in A1, through the same UI. */
export async function seedA2(h) {
  const { page } = h.phones.agent;
  await todayFacts(page, h.origin);
  await planRecipe(page, RECIPE_A, "Meal 2");
  for (const phone of [h.phones.human, h.phones.agent]) {
    await todayFacts(phone.page, h.origin);
    await markEaten(phone.page, "Meal 2");
  }
  h.compare("A2", "A2 seed (Meal 2 planned and eaten), human vs agent", h.snap(h.accounts.H.id), h.snap(h.accounts.G.id), ["tokens"]);
}

export async function humanA2(h) {
  const { page } = h.phones.human;
  const H = h.accounts.H;
  await h.step(A("A2-H1", "human", "Change three daily meals to five", "Settings → Meals per day → More meals → More meals → Change to 5 meals",
    "Affected dates are previewed before the change; Meal 2's plan and eaten mark stay"), async () => {
    await openSettings(page, h.origin);
    const before = await h.shot(page, "a2-h1-before");
    const preview = await withPreviewWatch(page, async () => {
      await tap(page, "More meals", { settle: 800 });
      await tap(page, "More meals", { settle: 800 });
    });
    const heldAt = h.snap(H.id).settings.meals_per_day;
    const status = await settingsStatus(page, "Meals per day");
    await tap(page, "Change to 5 meals", { settle: 2_000 });
    const after = await h.shot(page, "a2-h1-after");
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    return { actual: `preview: ${preview ?? "none"}; meals_per_day before confirm ${heldAt}; group reads "${status}"; Today slots ${facts.slots.length}; eaten ${facts.eaten.join(",")}; meals_per_day ${snap.settings.meals_per_day}`,
      pass: Boolean(preview) && heldAt === 3 && snap.settings.meals_per_day === 5 && facts.slots.length === 5 && facts.eaten.includes("Meal 2"),
      persisted: { settings: snap.settings, selections: snap.selections, consumed: snap.consumed }, afterReload: facts, before, after };
  });
  await h.step(A("A2-H2", "human", "Swap one dish", `Meal 3 → Plan ${RECIPE_B}; then Swap Meal 3`,
    "Swap offers alternatives for the slot; Meal 2 stays eaten"), async () => {
    await todayFacts(page, h.origin);
    await planRecipe(page, RECIPE_B, "Meal 3");
    const before = await h.shot(page, "a2-h2-before");
    const swap = await swapOptions(page, "Meal 3");
    const after = await h.shot(page, "a2-h2-after");
    await page.getByRole("region", { name: "Swap Meal 3" }).getByRole("button", { name: "Close" }).click({ timeout: 3_000 }).catch(() => {});
    return { actual: `Swap Meal 3 offers ${swap.options.length} option(s); status "${swap.status ?? "—"}"`,
      pass: swap.options.length > 0, persisted: pick(h.snap(H.id), ["selections", "food_marks", "saved_meals"]), before, after };
  });
  await h.step(A("A2-H3", "human", "Replace the dish another way", `Plan → ${RECIPE_C} → Put it in a meal → Meal 3 → Put in Meal 3, today`,
    "The picker says Meal 3 is taken; Meal 3 then shows the new dish; Meal 2 untouched; one selection per slot"), async () => {
    await todayFacts(page, h.origin);
    let before = null;
    const label = await planRecipe(page, RECIPE_C, "Meal 3", async () => { before = await h.shot(page, "a2-h3-before"); });
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    const perSlot = new Set(snap.selections.map((s) => `${s.local_date}/${s.slot_id}`)).size === snap.selections.length;
    if (/Empty/i.test(label)) h.finding(`meal picker labels the already planned slot "${label}"`);
    return { actual: `picker says "${label}" for the planned slot; titles ${facts.titles.join(" / ")}; selections ${snap.selections.map((s) => `${s.slot_id}:${s.recipe_name}`).join(", ")}`,
      pass: facts.titles.includes(RECIPE_C) && !facts.titles.includes(RECIPE_B) && facts.eaten.includes("Meal 2") && perSlot && !/Empty/i.test(label),
      persisted: { selections: snap.selections }, afterReload: facts, before, after: await h.shot(page, "a2-h3-after") };
  });
  await h.step(A("A2-H4", "human", "Log, then undo", "Meal 3 → Log → Confirm eaten amount → Eaten, Meal 3. Undo",
    "Undo leaves Meal 3 not eaten, Meal 2 eaten, kcal back to Meal 2's only, no duplicate rows"), async () => {
    const start = await todayFacts(page, h.origin);
    await markEaten(page, "Meal 3");
    const mid = await todayFacts(page, h.origin, { reload: false });
    const before = await h.shot(page, "a2-h4-before");
    await undoEaten(page, "Meal 3");
    const facts = await todayFacts(page, h.origin);
    const snap = h.snap(H.id);
    const day = snap.plan_days.find((d) => d.eaten.length || d.marked.length);
    return { actual: `kcal ${start.kcalLogged} → ${mid.kcalLogged} → ${facts.kcalLogged}; eaten after undo ${facts.eaten.join(",")}; marks ${JSON.stringify(day ?? null)}; log rows ${snap.log_entries}`,
      pass: mid.eaten.includes("Meal 3") && !facts.eaten.includes("Meal 3") && facts.eaten.includes("Meal 2")
        && facts.kcalLogged === start.kcalLogged && snap.log_entries === 0,
      persisted: { plan_days: snap.plan_days, consumed: snap.consumed, consumed_requests: snap.consumed_requests, undo_requests: snap.undo_requests },
      afterReload: facts, before, after: await h.shot(page, "a2-h4-after") };
  });
  await h.step(A("A2-H5", "human", "Pinned foods kept", "(not driven: the only pin control is \"Keep this ingredient in my plan\" on a shopping line)",
    "A pinned food survives the change to five meals and the swap"), async () => ({
    actual: "not exercised: a pin needs an accepted shopping list, which this replay does not build", blocked: true }));
}

export async function agentA2(h) {
  const mcp = h.mcp;
  await h.step(A("A2-G1", "agent", "Read the seeded day", "get_today",
    "Agent sees what the person sees: Meal 2 eaten and its energy counted"), async () => {
    const s = todaySummary((await mcp.call("get_today")).payload);
    const ui = await todayFacts(h.phones.agent.page, h.origin);
    return { actual: `get_today ${JSON.stringify(s)}; the same account's Today shows eaten ${ui.eaten.join(",")} and ${ui.kcalLogged} kcal logged`,
      pass: s.meals >= 1 || (typeof s.kcal === "number" && s.kcal > 0), persisted: s, afterReload: { eaten: ui.eaten, kcalLogged: ui.kcalLogged } };
  });
  for (const [id, title, intent] of [["A2-G2", "Change three daily meals to five", "change meals per day"],
    ["A2-G3", "Preview affected dates", "preview affected dates"], ["A2-G4", "Swap one dish", "swap a dish"],
    ["A2-G5", "Log, then undo", "log a meal"]]) {
    await h.step(A(id, "agent", title, "(no call: no tool)", "Agent can do what the person did"), async () => (
      missingIntents(h.toolNames).includes(intent)
        ? { actual: `tools/list has no tool to ${intent}`, gap: true }
        : { actual: `a tool for "${intent}" exists; this replay does not call it yet`, blocked: true }));
  }
  await h.step(A("A2-G6", "agent", "Ask Dash in words", "Ask JADOS → \"Change my day to 5 meals\" (1 coach turn)",
    "Dash proposes the change with its affected dates"), async () => {
    const { page } = h.phones.agent;
    await page.getByRole("button", { name: "Ask JADOS" }).last().click();
    await page.waitForTimeout(1_000);
    const box = page.getByRole("searchbox", { name: "Ask JADOS" });
    await box.fill("Change my day to 5 meals");
    h.coachTurns += 1;
    await box.press("Enter");
    await page.waitForTimeout(12_000);
    const alert = (await page.getByRole("dialog", { name: "Chat with JADOS" }).getByRole("alert").allInnerTexts().catch(() => [])).join(" ").replace(/\s+/g, " ");
    const after = await h.shot(page, "a2-g6-after");
    if (alert) h.finding(`Dash, refused by the data-terms gate: "${alert.slice(0, 160)}"`);
    return { actual: `${NL_GAP}. Dash says: "${alert.slice(0, 200) || "no alert"}"`, gap: true, after,
      persisted: { meals_per_day: h.snap(h.accounts.G.id).settings.meals_per_day } };
  });
  h.compare("A2", "after A2, human vs agent (token rows left out)", h.snap(h.accounts.H.id), h.snap(h.accounts.G.id), ["tokens"]);
}

export async function humanA6(h) {
  const { page } = h.phones.human;
  const H = h.accounts.H;
  let raw = null;
  await h.step(A("A6-H1", "human", "Change a setting", "Settings → Shift the whole day → Shift the day later",
    "The shift is saved and survives a reload"), async () => {
    await openSettings(page, h.origin);
    const before = await h.shot(page, "a6-h1-before");
    await tap(page, "Shift the day later", { settle: 2_500 });
    const label = () => page.getByText(/^(On schedule|\d+ minutes (earlier|later))$/).first().innerText();
    const status = await label();
    await openSettings(page, h.origin);
    const snap = h.snap(H.id);
    return { actual: `Settings reads "${status}"; shift_minutes ${snap.settings.shift_minutes}`, pass: snap.settings.shift_minutes > 0,
      persisted: { settings: snap.settings }, afterReload: await label(), before, after: await h.shot(page, "a6-h1-after") };
  });
  await h.step(A("A6-H2", "human", "Timezone confirmed", "Read Settings for the zone the reminders use",
    `The zone in use (${ZONE}) is saved and shown`), async () => {
    const snap = h.snap(H.id);
    const body = await page.locator("body").innerText();
    const shown = body.includes(ZONE);
    return { actual: `saved zone ${snap.settings.time_zone}; shown in Settings: ${shown}`, pass: snap.settings.time_zone === ZONE && shown,
      persisted: { time_zone: snap.settings.time_zone }, after: await h.shot(page, "a6-h2-after") };
  });
  await h.step(A("A6-H3", "human", "Schedule a reminder", "Settings → Calendar reminders → Add to Calendar (twice)",
    "A reminder is scheduled and confirmed with its time and zone; a second tap does not duplicate it"), async () => {
    const before = await h.shot(page, "a6-h3-before");
    const first = await calendarExport(page);
    const second = await calendarExport(page);
    const stable = first.uids.length > 0 && JSON.stringify(first.uids) === JSON.stringify(second.uids);
    h.gapNote("No server-side reminder exists: Calendar reminders is a one-way .ics export, with no stored schedule to confirm or cancel");
    return { actual: `file ${first.file}; ${first.events} events, ${first.alarms ?? 0} alarms, zones ${JSON.stringify(first.zones)}; status "${first.status}"; UIDs stable across two taps: ${stable}`,
      gap: true, persisted: { first: { events: first.events, zones: first.zones, starts: first.starts }, stable }, before, after: await h.shot(page, "a6-h3-after") };
  });
  await h.step(A("A6-H4", "human", "Revoke a permission", "Settings → Personal MCP tokens → New token → Create token → Done → Revoke → Revoke now",
    "Token is revoked and the list says so"), async () => {
    raw = await createTokenInSettings(page, "a6-human");
    const before = await h.shot(page, "a6-h4-before");
    const text = await revokeTokenInSettings(page);
    const snap = h.snap(H.id);
    return { actual: `tokens ${JSON.stringify(snap.tokens)}; section reads "${text.slice(0, 140)}"`, pass: snap.tokens.revoked === 1 && snap.tokens.active === 0,
      persisted: { tokens: snap.tokens }, before, after: await h.shot(page, "a6-h4-after") };
  });
  await h.step(A("A6-H5", "human", "Retry after revoke", "Use the revoked token once (MCP get_today); then Settings → Sync now",
    "Revoked token is refused (401); the sync line matches what the server holds"), async () => {
    const res = await new McpClient(h.origin, raw).call("get_today");
    await tap(page, "Sync now", { settle: 3_000 });
    const status = await syncLine(page);
    const saved = h.snap(H.id).settings.shift_minutes;
    return { actual: `revoked token → ${res.status}; after Sync now the app reads "${status}"; the server holds shift_minutes ${saved}`,
      pass: res.status === 401 && /Everything is sent/.test(status) && saved > 0,
      persisted: { tokens: h.snap(H.id).tokens }, after: await h.shot(page, "a6-h5-after") };
  });
}

export async function agentA6(h) {
  const G = h.accounts.G;
  const mcp = h.mcp;
  const requestId = requestIdFor(h.seed, "a6-water");
  await h.step(A("A6-G1", "agent", "Change a setting", "(no call: no settings tool)", "Agent can change the same setting"),
    async () => ({ actual: "tools/list has no tool to change a setting", gap: true }));
  await h.step(A("A6-G2", "agent", "Timezone confirmed", "get_today", `get_today names the zone (${ZONE})`), async () => {
    const s = todaySummary((await mcp.call("get_today")).payload);
    return { actual: `zone ${s.zone}`, pass: s.zone === ZONE, persisted: { zone: s.zone } };
  });
  await h.step(A("A6-G3", "agent", "Schedule a reminder", "(no call: no reminder tool)", "Agent can schedule a reminder"),
    async () => ({ actual: "tools/list has no tool to schedule a reminder", gap: true }));
  await h.step(A("A6-G4", "agent", "Write, then retry the same write", "log_water {cups: 2, requestId R} twice",
    "First applied, retry answers duplicate; one water row"), async () => {
    const one = await mcp.call("log_water", { date: h.anchor, cups: 2, requestId });
    const two = await mcp.call("log_water", { date: h.anchor, cups: 2, requestId });
    const snap = h.snap(G.id);
    return { actual: `first ${one.payload?.status ?? one.status}, retry ${two.payload?.status ?? two.status}; water rows ${JSON.stringify(snap.water)}`,
      pass: one.payload?.status === "applied" && two.payload?.status === "duplicate" && snap.water.length === 1, persisted: { water: snap.water } };
  });
  await h.step(A("A6-G5", "agent", "Revoke a permission", "DELETE /api/connectors/tokens/{id} (member session)",
    "204; token marked revoked"), async () => {
    const status = await revokeToken(h.phones.agent.page, h.origin, G.id, h.tokens.G.id);
    const snap = h.snap(G.id);
    return { actual: `DELETE ${status}; tokens ${JSON.stringify(snap.tokens)}`, pass: status === 204 && snap.tokens.active === 0,
      persisted: { tokens: snap.tokens } };
  });
  await h.step(A("A6-G6", "agent", "Retry after revoke", "log_water {cups: 3, new requestId} with the revoked token",
    "401; water unchanged; no false success"), async () => {
    const res = await mcp.call("log_water", { date: h.anchor, cups: 3, requestId: requestIdFor(h.seed, "a6-water-after-revoke") });
    const snap = h.snap(G.id);
    return { actual: `${res.status} ${res.error ?? ""}; water ${JSON.stringify(snap.water)}`,
      pass: res.status === 401 && snap.water.length === 1 && snap.water[0].cups === 2, persisted: { water: snap.water } };
  });
  h.compare("A6", "after A6, human vs agent", h.snap(h.accounts.H.id), h.snap(G.id));
}
