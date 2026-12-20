/** Journey A5: live lift, offline set, pause/resume, finish, duplicate watch workout, next meal. */
import { setTimeout as sleep } from "node:timers/promises";
import { checkMissingTools, ingestHealth, McpClient, mintHealthToken, mintToken, requestIdFor } from "./jados-journey.agent.mjs";
import { sqlUuid } from "./jados-journey.stack.mjs";
import { btn, collapse, flat, goto, openAt, planRecipe, role, tap, todayFacts, txt, visible, ZONE } from "./jados-journey.ui.mjs";

const EXERCISE = "Bench press", KCAL = 320, NEXT_MEAL = "Black bean and pepper rice bowls";
export const TRAINING_INTENTS = {
  "start a training session": ["start_training_session", "start_workout"],
  "record or correct a set": ["record_set", "update_training_session"],
  "pause, resume or finish a session": ["finish_training_session", "update_training_session"],
  "read training sessions": ["get_training_sessions", "list_training_sessions"], };
export const weekFigures = (text) => {
  const m = /(\d+) sessions? · (\d+) min · ([\d,]+|—) kcal/.exec(collapse(text));
  return m ? { sessions: Number(m[1]), minutes: Number(m[2]), kcal: m[3] === "—" ? null : Number(m[3].replaceAll(",", "")) } : null; };
export const watchPayload = ({ vendorId, start, end, kcal }, now = new Date()) => ({
  source_kind: "apple_healthkit", sent_at: now.toISOString(), tz: ZONE, version: 2, samples: [],
  workouts: [{ vendor_workout_id: vendorId, modality: "strength", start_time: start, end_time: end, active_kcal: kcal }], });
const training = (h, id) => h.qj(`select json_build_object(
  'sessions', (select coalesce(json_agg(json_build_object('kind', kind, 'status', status, 'ended', ended_at is not null,
    'sets', (select coalesce(json_agg(json_build_object('exercise', s->'exercise', 'reps', s->'reps', 'done', s->'done')), '[]')
      from jsonb_array_elements(sets) s)) order by created_at), '[]') from training_sessions where user_id = ${sqlUuid(id)}),
  'workouts', (select coalesce(json_agg(json_build_object('modality', modality, 'start', start_time, 'end', end_time,
    'kcal', active_kcal, 'manual', vendor_workout_id is null) order by created_at), '[]')
    from health_workouts where user_id = ${sqlUuid(id)} and deleted_at is null))`);
const savedSets = (t) => t.sessions.flatMap((s) => s.sets.map((x) => x.reps));
const plain = (t) => ({ sessions: t.sessions, workouts: t.workouts.map(({ modality, kcal, manual }) => ({ modality, kcal, manual })) });
const setsShown = (p) => p.evaluate(() => [...document.querySelectorAll("main li")]
  .map((e) => e.innerText.replace(/\s+/g, " ")).filter((t) => /^Set \d+ \d/.test(t)).map((t) => t.replace(/ Correct$/, "")));
const openTrain = (p, o) => openAt(p, `${o}/train`, role(p, "region", "Training sessions"), 3_000);
const recordSet = async (p, w, r) => {
  await role(p, "textbox", "Weight").first().fill(w); await role(p, "textbox", "Reps").first().fill(r);
  await tap(p, /^Complete set/, { settle: 2_500 }); };
const settled = async (h, id, done, ms = 20_000) => {
  let now = training(h, id);
  for (const end = Date.now() + ms; !done(now) && Date.now() < end; now = training(h, id)) await sleep(1_000);
  return now; };
const bodyWeek = async (p, o) => {
  await goto(p, `${o}/body`);
  for (let i = 0; i < 30; i += 1) { await sleep(1_000); const w = weekFigures(await txt(p)); if (w) return w; }
  return null; };
const importFromWatch = async (h, p, id, w, n) => {
  const tok = await mintHealthToken(p, h.origin, id, "Fixture phone"), out = [];
  for (let i = 0; i < n; i += 1) out.push((await ingestHealth(h.origin, tok, watchPayload(w))).status);
  return out; };
export async function humanA5(h) {
  const { page, ctx } = h.phones.human, H = h.accounts.H;
  await h.s("A5-H1", "Start a lift and record a set", `Start lift → ${EXERCISE} → 135, 8`, "1 live session, 1 set", async () => {
    await openTrain(page, h.origin); const before = await h.shot(page, "a5-h1-before");
    await tap(page, "Start lift", { settle: 2_000 }); await page.locator("#exercise-name").fill(EXERCISE);
    await tap(page, "Use this exercise", { settle: 1_200 }); await recordSet(page, "135", "8");
    const saved = await settled(h, H.id, (t) => savedSets(t).length === 1);
    return { actual: `shown=${(await setsShown(page)).length} saved=${saved.sessions.map((s) => s.status)} reps=${savedSets(saved)}`,
      pass: saved.sessions.length === 1 && saved.sessions[0].status === "active" && savedSets(saved).join() === "8",
      persisted: plain(saved), before, after: await h.shot(page, "a5-h1-after") }; });
  await h.s("A5-H2", "Leave the app and come back", "Today → Train", "Same session open", async () => {
    await todayFacts(page, h.origin); await openTrain(page, h.origin);
    const shown = await setsShown(page), saved = training(h, H.id), live = await visible(page, "Finish lift");
    return { actual: `open=${live} shown=${shown.length} sessions=${saved.sessions.length}`,
      pass: live && shown.length === 1 && saved.sessions.length === 1,
      persisted: plain(saved), afterReload: shown, after: await h.shot(page, "a5-h2-after") }; });
  await h.s("A5-H3", "Record a set with no connection", "Offline → 140, 6 → online", "Queued offline, synced once", async () => {
    await ctx.setOffline(true); let offline, words;
    try {
      await sleep(1_500); await recordSet(page, "140", "6"); offline = await setsShown(page);
      words = /You are offline\. Saved on this phone[^.]*\./.exec(await flat(page, "main"))?.[0] ?? "no offline line";
    } finally { await ctx.setOffline(false); }
    const held = savedSets(training(h, H.id)).length, saved = await settled(h, H.id, (t) => savedSets(t).length === 2);
    await openTrain(page, h.origin); const shown = await setsShown(page);
    return { actual: `offline=${offline.length} "${words}" reps=${savedSets(saved)}`,
      pass: offline.length === 2 && held <= 2 && savedSets(saved).join() === "8,6" && saved.sessions.length === 1 && shown.length === 2,
      persisted: plain(saved), afterReload: shown, after: await h.shot(page, "a5-h3-after") }; });
  await h.s("A5-H4", "Pause and resume", "Pause → reload → Resume", "Paused across reload, then active", async () => {
    await tap(page, "Pause", { settle: 2_500 }); await openTrain(page, h.origin);
    const paused = await visible(page, "Resume"), row = training(h, H.id).sessions[0]?.status;
    await tap(page, "Resume", { settle: 2_500 }); const saved = await settled(h, H.id, (t) => t.sessions[0]?.status === "active");
    return { actual: `paused=${paused}(${row}) resumed=${saved.sessions.map((s) => s.status)} reps=${savedSets(saved)}`,
      pass: paused && row === "paused" && saved.sessions[0]?.status === "active" && savedSets(saved).join() === "8,6",
      persisted: plain(saved), after: await h.shot(page, "a5-h4-after") }; });
  await h.s("A5-H5", "Finish once", "Finish lift → Finish → reload", "1 finished session, 1 workout", async () => {
    const before = await h.shot(page, "a5-h5-before");
    await tap(page, "Finish lift", { settle: 1_200 }); await tap(page, "Finish", { settle: 3_000 });
    const saved = await settled(h, H.id, (t) => t.workouts.length > 0);
    await openTrain(page, h.origin); const listed = /Recent sessions/.test(await flat(page, "main"));
    return { actual: `sessions=${saved.sessions.map((s) => s.status)} workouts=${saved.workouts.length} listed=${listed}`,
      pass: saved.sessions.length === 1 && saved.sessions[0].status === "finished" && saved.workouts.length === 1
        && savedSets(saved).join() === "8,6" && listed,
      persisted: plain(saved), afterReload: { listed }, before, after: await h.shot(page, "a5-h5-after") }; });
  await h.s("A5-H6", "The watch sends the same workout, twice", `Health payload (${KCAL} kcal) ×2`,
    `2 records, week counts 1/${KCAL}`, async () => {
    const own = training(h, H.id).workouts[0]; if (!own) return { actual: "no finished workout to match", blocked: true };
    const ans = await importFromWatch(h, page, H.id, { vendorId: "jados-a5-watch-1", start: own.start, end: own.end, kcal: KCAL }, 2);
    const saved = training(h, H.id), week = await bodyWeek(page, h.origin);
    return { actual: `ingest=${ans} workouts=${saved.workouts.length} week=${JSON.stringify(week)}`,
      pass: ans.every((a) => a === 200) && saved.workouts.length === 2 && week?.sessions === 1 && week?.kcal === KCAL,
      persisted: plain(saved), after: await h.shot(page, "a5-h6-after") }; });
  await h.s("A5-H7", "See the next meal", `Train → open lift → Today`, "Names Today's next meal", async () => {
    const { planned } = await todayFacts(page, h.origin); if (!planned.length) await planRecipe(page, NEXT_MEAL, "Meal 3");
    await openTrain(page, h.origin); await btn(role(page, "region", "Training sessions"), /^Lift/).first().click();
    const row = role(page, "region", "Next meal"); await role(row, "link", "Open Today").waitFor({ timeout: 30_000 }).catch(() => {});
    const onTrain = await row.count() ? collapse(await row.innerText()) : null, after = await h.shot(page, "a5-h7-after");
    await todayFacts(page, h.origin); const onToday = await page.locator(".nextMeal b").first().innerText().catch(() => null);
    return { actual: `Train="${onTrain ?? "none"}" Today="${onToday}"`,
      pass: !!onToday && (planned.length > 0 || onToday === NEXT_MEAL) && !!onTrain?.includes(onToday), after }; }); }
export async function agentA5(h) {
  const { page } = h.phones.agent, G = h.accounts.G;
  const token = await mintToken(page, h.origin, G.id, "a5-agent", ["read", "health:read", "health:write"]);
  h.tokens.G5 = token; const mcp = new McpClient(h.origin, token.raw), end = new Date(Date.now() - 60_000);
  const workout = { requestId: requestIdFor(h.seed, "a5-workout"), modality: "strength",
    start: new Date(end.getTime() - 45 * 60_000).toISOString(), end: end.toISOString() };
  await h.s("A5-G1", "Run a live session", "tools/list", "Start, record, finish session",
    () => checkMissingTools(h, mcp, TRAINING_INTENTS));
  await h.s("A5-G2", "Log a workout, then retry it", "log_workout ×2", "One workout", async () => {
    const ans = [await mcp.call("log_workout", workout), await mcp.call("log_workout", workout)], saved = training(h, G.id);
    const oneId = new Set(ans.map((a) => a.payload?.workout?.id)).size === 1 && Boolean(ans[0].payload?.workout?.id);
    return { actual: `${ans.map((a) => a.status)} same=${oneId} saved=${saved.workouts.length}`,
      pass: oneId && saved.workouts.length === 1, persisted: plain(saved) }; });
  await h.s("A5-G3", "The watch sends the same workout, twice", `Health payload (${KCAL} kcal) ×2`,
    `Week counts 1 session, 45 min, ${KCAL}`, async () => {
    const ans = await importFromWatch(h, page, G.id,
      { vendorId: "jados-a5-watch-2", start: workout.start, end: workout.end, kcal: KCAL }, 2);
    const saved = training(h, G.id), week = await bodyWeek(page, h.origin);
    return { actual: `ingest=${ans} workouts=${saved.workouts.length} week=${JSON.stringify(week)}`,
      pass: ans.every((a) => a === 200) && saved.workouts.length === 2 && week?.sessions === 1 && week?.minutes === 45
        && week?.kcal === KCAL, persisted: { ...plain(saved), week }, after: await h.shot(page, "a5-g3-after") }; });
  h.compare("A5", "workouts after A5, human vs agent",
    { workouts: plain(training(h, h.accounts.H.id)).workouts }, { workouts: plain(training(h, G.id)).workouts }); }
