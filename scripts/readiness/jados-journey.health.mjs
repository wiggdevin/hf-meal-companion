/** Journey A7: Body data provenance, missing metrics, old night label, and source revocation. */
import { setTimeout as sleep } from "node:timers/promises";
import { checkMissingTools, ingestHealth, McpClient, mintHealthToken, mintToken } from "./jados-journey.agent.mjs";
import { sqlUuid } from "./jados-journey.stack.mjs";
import { btn, collapse, goto, openSettings, tap, txt, ZONE } from "./jados-journey.ui.mjs";

export const STEPS = 6_241, SLEEP_MINUTES = 372;
const SOURCE = "Fixture health phone";
export const HEALTH_INTENTS = {
  "list the connected health sources": ["list_health_sources", "get_health_sources"],
  "remove a health source": ["revoke_health_source", "remove_health_source"], };
export const zoneDay = (offset, now = new Date()) => new Date(
  Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: ZONE }).format(now)}T12:00:00Z`) + offset * 86_400_000,
).toISOString().slice(0, 10);
export function healthPayload(now = new Date()) {
  const steps = `${zoneDay(-1, now)}T18:00:00Z`, night = Date.parse(`${zoneDay(-2, now)}T06:00:00Z`);
  const iso = (ms) => new Date(ms).toISOString();
  return { source_kind: "apple_healthkit", sent_at: now.toISOString(), tz: ZONE, version: 2, samples: [
    { type: "step_count", value: STEPS, unit: "count", start_time: steps,
      end_time: iso(Date.parse(steps) + 3_600_000), vendor_sample_id: "jados-a7-steps", device_label: SOURCE },
    { type: "sleep_asleep", value: SLEEP_MINUTES, unit: "min", start_time: iso(night),
      end_time: iso(night + SLEEP_MINUTES * 60_000), vendor_sample_id: "jados-a7-night", device_label: SOURCE },
  ] }; }
export function bodyFigures(text) {
  const t = collapse(text), card = /Sleep & recovery(.*?)Sleep shapes how/i.exec(t)?.[1] ?? "";
  return { sleep: /Asleep (\d+ h \d\d m|—)/i.exec(card)?.[1] ?? null, hrv: /HRV ([\d.]+ ms|—)/.exec(card)?.[1] ?? null,
    restingHeartRate: /Resting heart rate ([\d.]+ bpm|—)/i.exec(card)?.[1] ?? null, saysLastNight: /last night ·/i.test(card),
    source: /· (Apple Health|Oura|Logged here|Device|No source)/i.exec(card)?.[1] ?? null, steps: /([\d,]+) steps/.exec(t)?.[1] ?? null };
}
const targets = (h, id) => h.qj(`select coalesce(json_agg(json_build_object('rev', rev, 'from', effective_from,
  'train', kcal_train, 'rest', kcal_rest, 'protein', protein_g, 'fat', fat_g, 'carbs', carb_g) order by rev), '[]')
  from target_profiles where user_id = ${sqlUuid(id)}`);
const health = (h, id) => h.qj(`select json_build_object(
  'samples', (select count(*) from health_samples where user_id = ${sqlUuid(id)}),
  'sources', (select coalesce(json_agg(json_build_object('label', device_label, 'revoked', revoked_at is not null)
    order by created_at), '[]') from health_sources where user_id = ${sqlUuid(id)} and device_label = '${SOURCE}'))`);
const send = async (h, tok) => {
  const res = await ingestHealth(h.origin, tok, healthPayload()), b = await res.json().catch(() => ({}));
  return { status: res.status, rejected: b.rejected ?? b.error ?? null }; };
const readBody = async (p, o) => {
  await goto(p, `${o}/body`); let t = "";
  for (let i = 0; i < 30; i += 1) {
    await sleep(1_000); t = await txt(p);
    if (/Sleep & recovery/i.test(t) && !/Loading your nights/i.test(t) && /Manage sources/i.test(t)) break; }
  return collapse(t); };
export async function humanA7(h) {
  const { page } = h.phones.human, H = h.accounts.H, before = targets(h, H.id); let token = null;
  await h.s("A7-H1", "See imported figures and what is missing", "Ingest steps + old night → Body",
    "Figures w/ source; HRV/RHR missing", async () => {
    token = await mintHealthToken(page, h.origin, H.id, SOURCE, ZONE);
    const sent = await send(h, token), f = bodyFigures(await readBody(page, h.origin));
    return { actual: `ingest=${sent.status} Body=${JSON.stringify(f)}`,
      pass: sent.status === 200 && f.sleep === "6 h 12 m" && f.source === "Apple Health" && f.steps === "6,241"
        && f.hrv === "—" && f.restingHeartRate === "—", persisted: health(h, H.id), after: await h.shot(page, "a7-h1-after") }; });
  await h.s("A7-H2", "Read the age of a figure", "Sleep & recovery (old night)", "Does not say last night", async () => {
    const f = bodyFigures(await txt(page));
    return { actual: `sleep=${f.sleep} lastNight=${f.saysLastNight}`,
      pass: f.sleep !== null && !f.saysLastNight, after: await h.shot(page, "a7-h2-after") }; });
  await h.s("A7-H3", "Ask about fatigue and coffee", "Ask Dash why I am tired", "Evidence and limits",
    async () => ({ actual: "blocked: no local model (spend not authorized)", blocked: true }));
  await h.s("A7-H4", "Remove the source", "Settings → Apple Health → Revoke", "Revoked; resend 401", async () => {
    await openSettings(page, h.origin); await btn(page, /^Apple Health/).first().click();
    const rev = btn(page, `Revoke ${SOURCE}`); await rev.waitFor({ timeout: 20_000 });
    const shot = await h.shot(page, "a7-h4-before"); await rev.click();
    await tap(page, `Tap again to revoke ${SOURCE}`, { settle: 2_500 });
    const words = (await txt(page)).includes(`${SOURCE} · revoked`);
    const again = token ? await send(h, token) : { status: 0 }, saved = health(h, H.id);
    return { actual: `revoked=${words} saved=${JSON.stringify(saved.sources)} resend=${again.status}`,
      pass: words && saved.sources.length === 1 && saved.sources[0].revoked && again.status === 401,
      persisted: saved, before: shot, after: await h.shot(page, "a7-h4-after") }; });
  await h.s("A7-H5", "Read Body after the removal", "Open Body again", "Figures kept; targets unchanged", async () => {
    const text = await readBody(page, h.origin), f = bodyFigures(text);
    const same = JSON.stringify(targets(h, H.id)) === JSON.stringify(before), listed = text.includes(`${SOURCE} revoked`);
    return { actual: `Body=${JSON.stringify(f)} revoked=${listed} unchanged=${same}`,
      pass: f.sleep === "6 h 12 m" && f.steps === "6,241" && listed && same,
      persisted: health(h, H.id), afterReload: f, after: await h.shot(page, "a7-h5-after") }; }); }
export async function agentA7(h) {
  const { page } = h.phones.agent, G = h.accounts.G, before = targets(h, G.id);
  const sent = await send(h, await mintHealthToken(page, h.origin, G.id, SOURCE, ZONE));
  h.tokens.G7 = await mintToken(page, h.origin, G.id, "a7-agent", ["read", "health:read"]);
  h.tokens.G7b = await mintToken(page, h.origin, G.id, "a7-plain", ["read"]);
  const mcp = new McpClient(h.origin, h.tokens.G7.raw), range = { from: zoneDay(-6), to: zoneDay(0) };
  await h.s("A7-G1", "Read the same days", "get_body_data + get_sleep", "Same figures; gaps null", async () => {
    const body = (await mcp.call("get_body_data", range)).payload;
    const nights = (await mcp.call("get_sleep", range)).payload?.nights ?? [];
    const steps = (Array.isArray(body) ? body : []).map((d) => d.steps), mins = nights.map((n) => n.minutes);
    return { actual: `ingest=${sent.status} steps=${JSON.stringify(steps)} sleep=${JSON.stringify(mins)}`,
      pass: steps.filter((s) => s !== null).join() === String(STEPS) && mins.filter((m) => m !== null).join() === String(SLEEP_MINUTES)
        && nights.length === 7 && nights.every((n) => n.hrv === null && n.rhr === null), persisted: health(h, G.id) }; });
  await h.s("A7-G2", "Read sleep without permission", "get_sleep (read-only)", "Refused; no leak", async () => {
    const limited = new McpClient(h.origin, h.tokens.G7b.raw); const offered = (await limited.tools()).names.includes("get_sleep");
    const leaked = JSON.stringify((await limited.call("get_sleep", range)).payload ?? null).includes(String(SLEEP_MINUTES));
    return { actual: `offered=${offered} leaked=${leaked}`, pass: !leaked }; });
  await h.s("A7-G3", "Remove the source", "tools/list", "List and remove source", () => checkMissingTools(h, mcp, HEALTH_INTENTS));
  await h.s("A7-G4", "Read today's adjustment", "get_dynamic_nutrition", "Targets unchanged", async () => {
    const ans = await mcp.call("get_dynamic_nutrition", {}); const same = JSON.stringify(targets(h, G.id)) === JSON.stringify(before);
    return { actual: `status=${ans.status} recovery=${ans.payload?.recoveryState ?? "none"} unchanged=${same}`,
      pass: ans.status === 200 && Boolean(ans.payload) && !ans.payload.error && same }; }); }
