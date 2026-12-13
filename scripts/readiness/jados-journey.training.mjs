/**
 * Journey A5 (plan "05a · Training core"): start a lift, leave the app, lose the connection, pause,
 * finish, then receive the watch's own record of the same hour. The person drives the Train screen;
 * the agent logs one workout with its scoped tool. A "lock" here is leaving the page and coming back:
 * a real screen lock, background time and Apple Health itself need the phone and are not replayed.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { McpClient, mintToken, missingIntents, requestIdFor } from "./jados-journey.agent.mjs";
import { sqlJson } from "./jados-journey.stack.mjs";
import { planRecipe, tap, todayFacts, visible, ZONE } from "./jados-journey.ui.mjs";

const EXERCISE = "Bench press";
const KCAL = 320;
const NEXT_MEAL = "Black bean and pepper rice bowls";
const step = (id, path, title, input, expected) => ({ case: "A5", path, id, title, input, expected });

/** What each A5 action would need as an agent tool. Names are guesses, as in INTENT_TOOLS. */
export const TRAINING_INTENTS = {
  "start a training session": ["start_training_session", "start_workout"],
  "record or correct a set": ["record_set", "update_training_session"],
  "pause, resume or finish a session": ["finish_training_session", "update_training_session"],
  "read training sessions": ["get_training_sessions", "list_training_sessions"],
};

/** The counted week on the Body page, e.g. "1 session · 45 min · 320 kcal"; null when it is not shown. */
export function weekFigures(text) {
  const m = /(\d+) sessions? · (\d+) min · ([\d,]+|—) kcal/.exec(String(text).replace(/\s+/g, " "));
  return m ? { sessions: Number(m[1]), minutes: Number(m[2]), kcal: m[3] === "—" ? null : Number(m[3].replaceAll(",", "")) } : null;
}

/** One Apple Health payload that holds one strength workout with the given window. */
export function watchPayload({ vendorId, start, end, kcal }, now = new Date()) {
  return { source_kind: "apple_healthkit", sent_at: now.toISOString(), tz: ZONE, version: 2, samples: [],
    workouts: [{ vendor_workout_id: vendorId, modality: "strength", start_time: start, end_time: end, active_kcal: kcal }] };
}

/** Sessions and workouts as saved, oldest first. */
function training(h, userId) {
  if (!/^[0-9a-f-]{36}$/.test(userId)) throw new Error("not a uuid");
  const u = `'${userId}'`;
  return sqlJson(h.stack, `select json_build_object(
    'sessions', (select coalesce(json_agg(json_build_object('kind', kind, 'status', status, 'ended', ended_at is not null,
      'sets', (select coalesce(json_agg(json_build_object('exercise', s->'exercise', 'reps', s->'reps', 'done', s->'done')), '[]')
        from jsonb_array_elements(sets) s)) order by created_at), '[]') from training_sessions where user_id = ${u}),
    'workouts', (select coalesce(json_agg(json_build_object('modality', modality, 'start', start_time, 'end', end_time,
      'kcal', active_kcal, 'manual', vendor_workout_id is null) order by created_at), '[]')
      from health_workouts where user_id = ${u} and deleted_at is null))`);
}
const savedSets = (t) => t.sessions.flatMap((s) => s.sets.map((x) => x.reps));
/** The saved rows without clock times, for the receipt. */
const plain = (t) => ({ sessions: t.sessions, workouts: t.workouts.map(({ modality, kcal, manual }) => ({ modality, kcal, manual })) });

async function openTrain(page, origin) {
  await page.goto(`${origin}/train`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByRole("region", { name: "Training sessions" }).waitFor({ timeout: 60_000 });
  await sleep(3_000);
}

const main = async (page) => (await page.locator("main").innerText()).replace(/\s+/g, " ");
const setsShown = (page) => page.evaluate(() => [...document.querySelectorAll("main li")]
  .map((e) => e.innerText.replace(/\s+/g, " ")).filter((t) => /^Set \d+ \d/.test(t)).map((t) => t.replace(/ Correct$/, "")));

async function recordSet(page, weight, reps) {
  await page.getByRole("textbox", { name: "Weight" }).first().fill(weight);
  await page.getByRole("textbox", { name: "Reps" }).first().fill(reps);
  await tap(page, /^Complete set/, { settle: 2_500 });
}

/** Reads until `done` accepts the saved rows or the time is up; returns the last reading either way. */
async function settled(h, userId, done, timeout = 20_000) {
  const end = Date.now() + timeout;
  let now = training(h, userId);
  while (!done(now) && Date.now() < end) { await sleep(1_000); now = training(h, userId); }
  return now;
}

async function bodyWeek(page, origin) {
  await page.goto(`${origin}/body`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  let week = null;
  for (let i = 0; i < 30 && !week; i += 1) { await sleep(1_000); week = weekFigures(await page.locator("body").innerText()); }
  return week;
}

/** A per-source Apple Health token from the member's own session, then the payload, sent `times` times. */
async function importFromWatch(h, page, userId, workout, times) {
  const headers = { "x-smc-account": userId, "content-type": "application/json", origin: h.origin };
  const minted = await page.request.post(`${h.origin}/api/health/tokens`, { headers, data: { kind: "apple_healthkit", device_label: "Fixture phone" } });
  const { token } = await minted.json().catch(() => ({}));
  if (!token) throw new Error(`health token ${minted.status()}`);
  const answers = [];
  for (let i = 0; i < times; i += 1) {
    const res = await fetch(`${h.origin}/api/health/ingest`, { method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(watchPayload(workout)) });
    answers.push(res.status);
  }
  return answers;
}

export async function humanA5(h) {
  const { page, ctx } = h.phones.human;
  const H = h.accounts.H;
  await h.step(step("A5-H1", "human", "Start a lift and record a set", `Train → Start lift → ${EXERCISE} → Use this exercise → 135, 8 → Complete set 1`,
    "One live session with one set, saved to the account"), async () => {
    await openTrain(page, h.origin);
    const before = await h.shot(page, "a5-h1-before");
    await tap(page, "Start lift", { settle: 2_000 });
    await page.locator("#exercise-name").fill(EXERCISE);
    await tap(page, "Use this exercise", { settle: 1_200 });
    await recordSet(page, "135", "8");
    const saved = await settled(h, H.id, (t) => savedSets(t).length === 1);
    return { actual: `sets shown ${JSON.stringify(await setsShown(page))}; saved sessions ${saved.sessions.map((s) => s.status)}, reps ${savedSets(saved)}`,
      pass: saved.sessions.length === 1 && saved.sessions[0].status === "active" && savedSets(saved).join() === "8",
      persisted: plain(saved), before, after: await h.shot(page, "a5-h1-after") };
  });
  await h.step(step("A5-H2", "human", "Leave the app and come back", "Today → Train",
    "The same session is open with its set; no second session"), async () => {
    await todayFacts(page, h.origin);
    await openTrain(page, h.origin);
    const shown = await setsShown(page);
    const saved = training(h, H.id);
    const live = await visible(page, "Finish lift");
    return { actual: `session open ${live}; sets shown ${JSON.stringify(shown)}; saved sessions ${saved.sessions.length}`,
      pass: live && shown.length === 1 && saved.sessions.length === 1, persisted: plain(saved), afterReload: shown, after: await h.shot(page, "a5-h2-after") };
  });
  await h.step(step("A5-H3", "human", "Record a set with no connection", "Connection off → 140, 6 → Complete set 2 → connection on",
    "The set is on the phone while offline, then in the account once"), async () => {
    await ctx.setOffline(true);
    let offline;
    let words;
    try {
      await sleep(1_500);
      await recordSet(page, "140", "6");
      offline = await setsShown(page);
      words = /You are offline\. Saved on this phone[^.]*\./.exec(await main(page))?.[0] ?? "no offline line";
    } finally { await ctx.setOffline(false); }
    const held = savedSets(training(h, H.id)).length;
    const saved = await settled(h, H.id, (t) => savedSets(t).length === 2);
    await openTrain(page, h.origin);
    const shown = await setsShown(page);
    return { actual: `offline: ${offline.length} sets shown, "${words}"; back online: reps saved ${savedSets(saved)}`,
      pass: offline.length === 2 && held <= 2 && savedSets(saved).join() === "8,6" && saved.sessions.length === 1 && shown.length === 2,
      persisted: plain(saved), afterReload: shown, after: await h.shot(page, "a5-h3-after") };
  });
  await h.step(step("A5-H4", "human", "Pause and resume", "Pause → reload → Resume", "The session is still paused after a reload, then runs again; the sets stay"), async () => {
    await tap(page, "Pause", { settle: 2_500 });
    await openTrain(page, h.origin);
    const paused = await visible(page, "Resume");
    const pausedRow = training(h, H.id).sessions[0]?.status;
    await tap(page, "Resume", { settle: 2_500 });
    const saved = await settled(h, H.id, (t) => t.sessions[0]?.status === "active");
    return { actual: `paused after reload ${paused} (saved ${pausedRow}); after Resume saved ${saved.sessions.map((s) => s.status)}, reps ${savedSets(saved)}`,
      pass: paused && pausedRow === "paused" && saved.sessions[0]?.status === "active" && savedSets(saved).join() === "8,6",
      persisted: plain(saved), after: await h.shot(page, "a5-h4-after") };
  });
  await h.step(step("A5-H5", "human", "Finish once", "Finish lift → Finish → reload", "One finished session and one workout; the sets are still there"), async () => {
    const before = await h.shot(page, "a5-h5-before");
    await tap(page, "Finish lift", { settle: 1_200 });
    await tap(page, "Finish", { settle: 3_000 });
    const saved = await settled(h, H.id, (t) => t.workouts.length > 0);
    await openTrain(page, h.origin);
    const listed = /Recent sessions/.test(await main(page));
    return { actual: `saved sessions ${saved.sessions.map((s) => s.status)}; workouts ${saved.workouts.length}; reps ${savedSets(saved)}; listed after reload ${listed}`,
      pass: saved.sessions.length === 1 && saved.sessions[0].status === "finished" && saved.workouts.length === 1 && savedSets(saved).join() === "8,6" && listed,
      persisted: plain(saved), afterReload: { listed }, before, after: await h.shot(page, "a5-h5-after") };
  });
  await h.step(step("A5-H6", "human", "The watch sends the same workout, twice", `Apple Health payload with the session's window and ${KCAL} kcal, sent twice; then Body`,
    `Two records are kept and the week counts one session and ${KCAL} kcal`), async () => {
    const own = training(h, H.id).workouts[0];
    if (!own) return { actual: "no finished workout to match", blocked: true };
    const answers = await importFromWatch(h, page, H.id, { vendorId: "jados-a5-watch-1", start: own.start, end: own.end, kcal: KCAL }, 2);
    const saved = training(h, H.id);
    const week = await bodyWeek(page, h.origin);
    return { actual: `ingest ${answers}; records ${saved.workouts.length}; Body counts ${week ? `${week.sessions} session(s), ${week.kcal} kcal` : "nothing shown"}`,
      pass: answers.every((a) => a === 200) && saved.workouts.length === 2 && week?.sessions === 1 && week?.kcal === KCAL,
      persisted: plain(saved), after: await h.shot(page, "a5-h6-after") };
  });
  await h.step(step("A5-H7", "human", "See the next meal", `Plan ${NEXT_MEAL} for Meal 3 when Today has no meal yet; Train → open the finished lift; then Today`,
    "The finished session names the next meal, the one Today shows"), async () => {
    const { planned } = await todayFacts(page, h.origin);
    if (!planned.length) await planRecipe(page, NEXT_MEAL, "Meal 3");
    await openTrain(page, h.origin);
    await page.getByRole("region", { name: "Training sessions" }).getByRole("button", { name: /^Lift/ }).first().click();
    const row = page.getByRole("region", { name: "Next meal" });
    await row.getByRole("link", { name: "Open Today" }).waitFor({ timeout: 30_000 }).catch(() => {});
    const onTrain = await row.count() ? (await row.innerText()).replace(/\s+/g, " ") : null;
    const after = await h.shot(page, "a5-h7-after");
    await todayFacts(page, h.origin);
    const onToday = await page.locator(".nextMeal b").first().innerText().catch(() => null);
    return { actual: `Train: ${onTrain ?? "no next meal"}; Today: ${onToday}`, pass: !!onToday && (planned.length > 0 || onToday === NEXT_MEAL) && !!onTrain?.includes(onToday), after };
  });
}

export async function agentA5(h) {
  const { page } = h.phones.agent;
  const G = h.accounts.G;
  const token = await mintToken(page, h.origin, G.id, "a5-agent", ["read", "health:read", "health:write"]);
  h.tokens.G5 = token;
  const mcp = new McpClient(h.origin, token.raw);
  const end = new Date(Date.now() - 60_000);
  const start = new Date(end.getTime() - 45 * 60_000);
  const workout = { requestId: requestIdFor(h.seed, "a5-workout"), modality: "strength", start: start.toISOString(), end: end.toISOString() };
  await h.step(step("A5-G1", "agent", "Run a live session", "tools/list", "The agent can start, record and finish a session"), async () => {
    const missing = missingIntents((await mcp.tools()).names, TRAINING_INTENTS);
    for (const intent of missing) h.gapNote(`agent: no tool to ${intent}`);
    return { actual: missing.length ? `no tool to: ${missing.join("; ")}` : "all present", gap: missing.length > 0, pass: missing.length === 0 };
  });
  await h.step(step("A5-G2", "agent", "Log a workout, then retry it", "log_workout {requestId R, strength, 45 min} twice", "One workout"), async () => {
    const answers = [await mcp.call("log_workout", workout), await mcp.call("log_workout", workout)];
    const saved = training(h, G.id);
    const oneId = new Set(answers.map((a) => a.payload?.workout?.id)).size === 1 && Boolean(answers[0].payload?.workout?.id);
    return { actual: `answers ${answers.map((a) => a.status)}, same workout ${oneId}; saved ${saved.workouts.length}`,
      pass: oneId && saved.workouts.length === 1, persisted: plain(saved) };
  });
  await h.step(step("A5-G3", "agent", "The watch sends the same workout, twice", `Apple Health payload with the same window and ${KCAL} kcal, sent twice; then Body`,
    `The week counts one session, 45 min and ${KCAL} kcal`), async () => {
    const answers = await importFromWatch(h, page, G.id, { vendorId: "jados-a5-watch-2", start: workout.start, end: workout.end, kcal: KCAL }, 2);
    const saved = training(h, G.id);
    const week = await bodyWeek(page, h.origin);
    return { actual: `ingest ${answers}; records ${saved.workouts.length}; Body counts ${JSON.stringify(week)}`,
      pass: answers.every((a) => a === 200) && saved.workouts.length === 2 && week?.sessions === 1 && week?.minutes === 45 && week?.kcal === KCAL,
      persisted: { ...plain(saved), week }, after: await h.shot(page, "a5-g3-after") };
  });
  h.compare("A5", "workouts after A5, human vs agent", { workouts: plain(training(h, h.accounts.H.id)).workouts }, { workouts: plain(training(h, G.id)).workouts });
}
