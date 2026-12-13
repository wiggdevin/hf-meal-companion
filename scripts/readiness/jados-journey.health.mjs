/**
 * Journey A7 (plan "06 · Adapt meals and charts"): read what the body data shows, see where a figure
 * came from and what is missing, then remove the data source. The person uses Body and Settings; the
 * agent reads the same days with scoped tools. "Ask about fatigue or coffee" needs a model, and no
 * model spend is authorized, so that step is BLOCKED and not guessed at.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { McpClient, mintToken, missingIntents } from "./jados-journey.agent.mjs";
import { sqlJson } from "./jados-journey.stack.mjs";
import { openSettings, tap, ZONE } from "./jados-journey.ui.mjs";

export const STEPS = 6_241;
export const SLEEP_MINUTES = 372;
const SOURCE = "Fixture health phone";
const step = (id, path, title, input, expected) => ({ case: "A7", path, id, title, input, expected });

/** What A7 would need as agent tools. Names are guesses, as in INTENT_TOOLS. */
export const HEALTH_INTENTS = {
  "list the connected health sources": ["list_health_sources", "get_health_sources"],
  "remove a health source": ["revoke_health_source", "remove_health_source"],
};

/** `YYYY-MM-DD` in the fixture zone, `offset` days from `now`. */
export function zoneDay(offset, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(now);
  return new Date(Date.parse(`${today}T12:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Steps for yesterday and one night that began three days ago. There is no HRV, resting heart rate
 * or weight, and no newer night, so a screen that fills a gap or calls the old night "last" is wrong.
 */
export function healthPayload(now = new Date()) {
  const steps = `${zoneDay(-1, now)}T18:00:00Z`;
  const night = Date.parse(`${zoneDay(-2, now)}T06:00:00Z`);
  const iso = (ms) => new Date(ms).toISOString();
  return { source_kind: "apple_healthkit", sent_at: now.toISOString(), tz: ZONE, version: 2, samples: [
    { type: "step_count", value: STEPS, unit: "count", start_time: steps, end_time: iso(Date.parse(steps) + 3_600_000),
      vendor_sample_id: "jados-a7-steps", device_label: SOURCE },
    { type: "sleep_asleep", value: SLEEP_MINUTES, unit: "min", start_time: iso(night), end_time: iso(night + SLEEP_MINUTES * 60_000),
      vendor_sample_id: "jados-a7-night", device_label: SOURCE },
  ] };
}

/** What the Body page says, read from its text. */
export function bodyFigures(text) {
  const t = String(text).replace(/\s+/g, " ");
  const sleepCard = /Sleep & recovery(.*?)Sleep shapes how/i.exec(t)?.[1] ?? "";
  return {
    sleep: /Asleep (\d+ h \d\d m|—)/i.exec(sleepCard)?.[1] ?? null,
    hrv: /HRV ([\d.]+ ms|—)/.exec(sleepCard)?.[1] ?? null,
    restingHeartRate: /Resting heart rate ([\d.]+ bpm|—)/i.exec(sleepCard)?.[1] ?? null,
    saysLastNight: /last night ·/i.test(sleepCard),
    source: /· (Apple Health|Oura|Logged here|Device|No source)/i.exec(sleepCard)?.[1] ?? null,
    steps: /([\d,]+) steps/.exec(t)?.[1] ?? null,
  };
}

function uid(userId) {
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error("not a uuid");
  return `'${userId}'`;
}
const targets = (h, userId) => sqlJson(h.stack, `select coalesce(json_agg(json_build_object('rev', rev, 'from', effective_from,
    'train', kcal_train, 'rest', kcal_rest, 'protein', protein_g, 'fat', fat_g, 'carbs', carb_g) order by rev), '[]')
  from target_profiles where user_id = ${uid(userId)}`);
const health = (h, userId) => sqlJson(h.stack, `select json_build_object(
  'samples', (select count(*) from health_samples where user_id = ${uid(userId)}),
  'sources', (select coalesce(json_agg(json_build_object('label', device_label, 'revoked', revoked_at is not null) order by created_at), '[]')
    from health_sources where user_id = ${uid(userId)} and device_label = '${SOURCE}'))`);

async function connect(h, page, userId) {
  const headers = { "x-smc-account": userId, "content-type": "application/json", origin: h.origin };
  const minted = await page.request.post(`${h.origin}/api/health/tokens`, { headers,
    data: { kind: "apple_healthkit", device_label: SOURCE, time_zone: ZONE } });
  const { token } = await minted.json().catch(() => ({}));
  if (!token) throw new Error(`health token ${minted.status()}`);
  return token;
}

async function send(h, token) {
  const res = await fetch(`${h.origin}/api/health/ingest`, { method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(healthPayload()) });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, rejected: body.rejected ?? body.error ?? null };
}

async function readBody(page, origin) {
  await page.goto(`${origin}/body`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  let text = "";
  for (let i = 0; i < 30; i += 1) {
    await sleep(1_000);
    text = await page.locator("body").innerText();
    if (/Sleep & recovery/i.test(text) && !/Loading your nights/i.test(text) && /Manage sources/i.test(text)) break;
  }
  return text.replace(/\s+/g, " ");
}

export async function humanA7(h) {
  const { page } = h.phones.human;
  const H = h.accounts.H;
  let token = null;
  const before = targets(h, H.id);
  await h.step(step("A7-H1", "human", "See imported figures and what is missing", "Apple Health sends steps and one older night; open Body",
    "Both figures show with their source; HRV and heart rate show as missing, not zero"), async () => {
    token = await connect(h, page, H.id);
    const sent = await send(h, token);
    const f = bodyFigures(await readBody(page, h.origin));
    return { actual: `ingest ${sent.status} (${JSON.stringify(sent.rejected)}); Body: ${JSON.stringify(f)}`,
      pass: sent.status === 200 && f.sleep === "6 h 12 m" && f.source === "Apple Health" && f.steps === "6,241" && f.hrv === "—" && f.restingHeartRate === "—",
      persisted: health(h, H.id), after: await h.shot(page, "a7-h1-after") };
  });
  await h.step(step("A7-H2", "human", "Read the age of a figure", "Read Sleep & recovery; the newest night began before yesterday",
    "The card does not call an old night last night"), async () => {
    const f = bodyFigures(await page.locator("body").innerText());
    return { actual: `sleep ${f.sleep}; says "Last night" ${f.saysLastNight}`, pass: f.sleep !== null && !f.saysLastNight, after: await h.shot(page, "a7-h2-after") };
  });
  await h.step(step("A7-H3", "human", "Ask about fatigue and coffee", "Ask Dash why I am tired", "An answer with its evidence, limits and missing data"),
    async () => ({ actual: "blocked: no local model (spend not authorized)", blocked: true }));
  await h.step(step("A7-H4", "human", "Remove the source", "Settings → Health connections → Apple Health → Revoke → Tap again to revoke",
    "The source is marked revoked and a later send is refused"), async () => {
    await openSettings(page, h.origin);
    await page.getByRole("button", { name: /^Apple Health/ }).first().click();
    const revoke = page.getByRole("button", { name: `Revoke ${SOURCE}`, exact: true });
    await revoke.waitFor({ timeout: 20_000 });
    const shot = await h.shot(page, "a7-h4-before");
    await revoke.click();
    await tap(page, `Tap again to revoke ${SOURCE}`, { settle: 2_500 });
    const words = (await page.locator("body").innerText()).includes(`${SOURCE} · revoked`);
    const again = token ? await send(h, token) : { status: 0 };
    const saved = health(h, H.id);
    return { actual: `sheet says revoked ${words}; saved ${JSON.stringify(saved.sources)}; later send answers ${again.status}`,
      pass: words && saved.sources.length === 1 && saved.sources[0].revoked && again.status === 401,
      persisted: saved, before: shot, after: await h.shot(page, "a7-h4-after") };
  });
  await h.step(step("A7-H5", "human", "Read Body after the removal", "Open Body again", "Earlier figures stay with their source, the source reads revoked, and the targets did not move"), async () => {
    const text = await readBody(page, h.origin);
    const f = bodyFigures(text);
    const same = JSON.stringify(targets(h, H.id)) === JSON.stringify(before);
    const listed = text.includes(`${SOURCE} revoked`);
    return { actual: `Body: ${JSON.stringify(f)}; source listed as revoked ${listed}; targets unchanged ${same}`,
      pass: f.sleep === "6 h 12 m" && f.steps === "6,241" && listed && same, persisted: health(h, H.id), afterReload: f, after: await h.shot(page, "a7-h5-after") };
  });
}

export async function agentA7(h) {
  const { page } = h.phones.agent;
  const G = h.accounts.G;
  const before = targets(h, G.id);
  const sourceToken = await connect(h, page, G.id);
  const sent = await send(h, sourceToken);
  const token = await mintToken(page, h.origin, G.id, "a7-agent", ["read", "health:read"]);
  h.tokens.G7 = token;
  const plain = await mintToken(page, h.origin, G.id, "a7-plain", ["read"]);
  h.tokens.G7b = plain;
  const mcp = new McpClient(h.origin, token.raw);
  const range = { from: zoneDay(-6), to: zoneDay(0) };
  await h.step(step("A7-G1", "agent", "Read the same days", "get_body_data and get_sleep, last 7 days",
    "The same figures as the person; a day with no reading is null, never 0"), async () => {
    const body = (await mcp.call("get_body_data", range)).payload;
    const nights = (await mcp.call("get_sleep", range)).payload?.nights ?? [];
    const days = Array.isArray(body) ? body : [];
    const steps = days.map((d) => d.steps);
    const minutes = nights.map((n) => n.minutes);
    return { actual: `ingest ${sent.status}; steps ${JSON.stringify(steps)}; sleep ${JSON.stringify(minutes)}; HRV ${JSON.stringify(nights.map((n) => n.hrv))}`,
      pass: steps.filter((s) => s !== null).join() === String(STEPS) && minutes.filter((m) => m !== null).join() === String(SLEEP_MINUTES)
        && nights.length === 7 && nights.every((n) => n.hrv === null && n.rhr === null), persisted: health(h, G.id) };
  });
  await h.step(step("A7-G2", "agent", "Read sleep without permission", "get_sleep with a token that holds only `read`", "Refused; nothing is shown"), async () => {
    const limited = new McpClient(h.origin, plain.raw);
    const offered = (await limited.tools()).names.includes("get_sleep");
    const answer = await limited.call("get_sleep", range);
    const leaked = JSON.stringify(answer.payload ?? null).includes(String(SLEEP_MINUTES));
    return { actual: `tool offered ${offered}; figures returned ${leaked}`, pass: !leaked };
  });
  await h.step(step("A7-G3", "agent", "Remove the source", "tools/list", "The agent can list and remove a source"), async () => {
    const missing = missingIntents((await mcp.tools()).names, HEALTH_INTENTS);
    for (const intent of missing) h.gapNote(`agent: no tool to ${intent}`);
    return { actual: missing.length ? `no tool to: ${missing.join("; ")}` : "all present", gap: missing.length > 0, pass: missing.length === 0 };
  });
  await h.step(step("A7-G4", "agent", "Read today's adjustment", "get_dynamic_nutrition, then the saved targets", "Reading body data never changes the targets"), async () => {
    const answer = await mcp.call("get_dynamic_nutrition", {});
    const same = JSON.stringify(targets(h, G.id)) === JSON.stringify(before);
    return { actual: `answer ${answer.status}, recovery ${answer.payload?.recoveryState ?? answer.payload?.error ?? "none"}; targets unchanged ${same}`,
      pass: answer.status === 200 && Boolean(answer.payload) && !answer.payload.error && same };
  });
}
