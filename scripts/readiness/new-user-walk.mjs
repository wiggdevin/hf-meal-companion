#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import process from "node:process";
import { localDate } from "./jados-journey.lib.mjs";
import { assertPortFree } from "./jados-journey.stack.mjs";
import { btn, goto as goUrl, role, txt } from "./jados-journey.ui.mjs";
import {
  assertLocalSupabase, calorieOn, fixtureDayTypeFor, loadPlaywright, markdownReceipt, parseArgs,
  planSlotWithCoach, poll, redact, scheduledSlotCount, SETTINGS_SECTION_TITLES,
  tickFirstPlannedSlot, verdictFor, waitForReact, weekCell, otpFor, LOCAL_NO_OTP,
  WALK_HYPOTHESES as HYPOTHESES, WALK_TITLES as TITLES, WALK_USER_TABLES as USER_TABLES,
} from "./new-user-walk.lib.mjs"; const ROOT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const STATE = `${process.env.HOME}/.claude/goal-state/sasha-new-user/lanes/W1`;
const SHOTS = `${process.env.HOME}/Inbox/screenshots/sasha-new-user-2026-09-20/baseline`;
const RECEIPT = `${STATE}/baseline.md`, ORIGIN = "http://localhost:3000", TRAINING_WEEKDAYS = [2];
const COACH_PLAN_REQUEST = "Plan Meal 1 for today with something simple, and put it on my plan.";
const { createClient } = createRequire(import.meta.url)("@supabase/supabase-js");
const args = parseArgs(process.argv.slice(2)); assertLocalSupabase(process.env.SUPABASE_TEST_URL);
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY, anonKey = process.env.SUPABASE_TEST_ANON_KEY;
if (!serviceKey || !anonKey) throw new Error("Local Supabase test keys are missing");
const admin = createClient(process.env.SUPABASE_TEST_URL, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const cronSecret = randomBytes(32).toString("base64url"), healthTokenKey = randomBytes(32).toString("base64url");
const secrets = [serviceKey, anonKey, cronSecret, healthTokenKey], results = [], users = [], browserIssues = [];
let server = null, browser = null, page = null, authPath = "OTP code";
let authFallbackReason = "", serverTail = "", cleanupStatus = "not run";
const authAccepted = (p) => p === "OTP code" || authFallbackReason === LOCAL_NO_OTP;
const safeErr = (e) => redact(e instanceof Error ? e.message : e, secrets).replaceAll("\n", " ");
const today = () => localDate("America/Denver"), go = (p, path) => goUrl(p, `${ORIGIN}${path}`);
const shot = (n, slug = TITLES[n - 1].replaceAll(" ", "-")) => `${SHOTS}/${String(n).padStart(2, "0")}-${slug}.png`;
const must = (lbl, res) => { if (res.error) throw new Error(`${lbl}: ${res.error.message}`); return res.data; };
const localFoodsCount = (p) => p.evaluate(() =>
  Object.keys(JSON.parse(localStorage.getItem("meal-companion:store:v1") ?? '{"foods":{}}').foods ?? {}).length);
async function startServer() {
  await assertPortFree(3000);
  const env = { ...process.env, SUPABASE_URL: process.env.SUPABASE_TEST_URL, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    NEXT_PUBLIC_SUPABASE_URL: process.env.SUPABASE_TEST_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anonKey,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey, COACH_ENABLED: "1", HEALTH_INGEST_ENABLED: "1", ESTIMATOR_ENABLED: "1",
    NEXT_PUBLIC_ESTIMATOR_UI: "1", NEXT_PUBLIC_CATALOG_SEARCH: "1", FEATURE_SCAN: "1", NEXT_PUBLIC_FEATURE_SCAN: "1",
    HEALTH_TOKEN_KEY: healthTokenKey, CRON_SECRET: cronSecret };
  server = spawn("pnpm", ["exec", "next", "dev", "-p", "3000"], { cwd: ROOT, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  for (const st of [server.stdout, server.stderr]) st.on("data", (c) => { serverTail = (serverTail + redact(c, secrets)).slice(-4000); });
  await poll(() => fetch(`${ORIGIN}/sign-in`).then((r) => r.status < 500, () => false), { timeout: 45_000, interval: 250 })
    .catch((e) => { throw new Error(`Dev server did not become ready: ${safeErr(e)} ${serverTail.slice(-800)}`); }); }
async function stopServer() {
  if (server?.pid) try { process.kill(-server.pid, "SIGTERM"); } catch { /* stopped */ }
  await poll(() => fetch(`${ORIGIN}/`, { redirect: "manual" }).then(() => false, () => true), { timeout: 10_000, interval: 150 }); }
async function makeUser(lane) {
  const email = `newuser-${lane}-${Date.now()}-${randomBytes(3).toString("hex")}@example.test`;
  const data = must("create user", await admin.auth.admin.createUser({ email, email_confirm: true }));
  users.push({ id: data.user.id, email }); return users.at(-1); }
async function countsFor(userId, tables = USER_TABLES) {
  const counts = {};
  for (const t of tables) {
    const r = await admin.from(t).select("*", { count: "exact", head: true }).eq("user_id", userId);
    if (r.error) throw new Error(`count ${t}: ${r.error.message}`); counts[t] = r.count ?? 0; }
  return counts; }
async function cleanup() {
  for (const u of users.reverse()) {
    for (const t of USER_TABLES) await admin.from(t).delete().eq("user_id", u.id);
    const del = await admin.auth.admin.deleteUser(u.id);
    if (del.error) throw new Error(`delete fixture user: ${del.error.message}`);
    if (Object.values(await countsFor(u.id)).some(Boolean)) throw new Error("Fixture rows remain after cleanup"); }
  cleanupStatus = `${users.length} fixture accounts deleted; direct user-row counts are zero`; }
async function signIn(p, user) {
  try {
    await go(p, "/sign-in"); await waitForReact(p, "Send me a sign-in link");
    await p.getByLabel("Email").fill(user.email); await btn(p, "Send me a sign-in link").click();
    await p.waitForFunction(() => /Check your email|did not send/.test(document.body.innerText), undefined, { timeout: 8_000 });
    if (/did not send/.test(await txt(p))) throw new Error("The real sign-in page could not send its email");
    const otp = await otpFor(user.email); await btn(p, "Use the code instead").click();
    await p.getByLabel("Code from the email").fill(otp); await btn(p, "Use the code").click();
    await p.waitForURL((u) => !u.pathname.startsWith("/sign-in"), { timeout: 12_000 }); return "OTP code";
  } catch (e) {
    authFallbackReason ||= safeErr(e);
    const gen = must("generate magic link", await admin.auth.admin.generateLink({
      type: "magiclink", email: user.email, options: { redirectTo: `${ORIGIN}/auth/callback` } }));
    await goUrl(p, gen.properties.action_link); const frag = new URLSearchParams(new URL(p.url()).hash.slice(1));
    const access_token = frag.get("access_token"), refresh_token = frag.get("refresh_token");
    if (!access_token || !refresh_token) throw new Error("Generated magic link returned no session");
    const ur = await fetch(`${process.env.SUPABASE_TEST_URL}/auth/v1/user`,
      { headers: { apikey: anonKey, Authorization: `Bearer ${access_token}` } });
    if (!ur.ok) throw new Error("Generated magic-link session could not read its user");
    const session = { access_token, refresh_token, expires_in: Number(frag.get("expires_in") ?? 3600),
      expires_at: Number(frag.get("expires_at") ?? 0), token_type: "bearer", user: await ur.json() };
    const name = `sb-${new URL(process.env.SUPABASE_TEST_URL).hostname.split(".")[0]}-auth-token`;
    await p.context().addCookies([{ name, value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
      url: ORIGIN, sameSite: "Lax", secure: false }]);
    await go(p, "/"); await p.waitForURL((u) => !u.pathname.startsWith("/sign-in"), { timeout: 12_000 });
    return "magic-link fallback"; } }
async function completeOnboarding(p, skip = false) {
  await go(p, "/onboarding"); await role(p, "heading", "Body", false).waitFor();
  if (skip) return void await btn(p, "Skip for now").click();
  for (const [l, v] of [["Feet", "5"], ["Inches", "6"], ["Birth year", "1990"]]) await role(p, "textbox", l).fill(v);
  await p.getByLabel("Sex used in formula").selectOption("female");
  const wt = role(p, "textbox", "Weight in pounds"); await wt.fill("150"); await wt.press("Tab"); await btn(p, "Next").click();
  for (const [hdg, pick] of [["Activity", [/^Light\b/, "Tue"]], ["Goal", [/^Maintain\b/]], ["Dietary preferences", ["No peanuts"]]]) {
    await role(p, "heading", hdg, false).waitFor(); for (const t of pick) await btn(p, t).click(); await btn(p, "Next").click(); }
  await role(p, "heading", "Your plan", false).waitFor(); await btn(p, "Use this plan").click();
  await p.waitForURL((u) => u.pathname === "/", { timeout: 20_000 }); }
async function step(n, command, fn) {
  let v; try { v = await fn(); } catch (e) { v = { observation: safeErr(e), pass: false }; }
  const screenshot = shot(n); if (!v.screenshotDone && page) await page.screenshot({ path: screenshot, fullPage: true }).catch(() => {});
  const status = v.pass ? "PASS" : "FAIL";
  results.push({ step: n, title: TITLES[n - 1], command, observation: redact(v.observation, secrets),
    status, hypothesis: HYPOTHESES[n - 1], screenshot });
  console.log(`STEP ${n} ${status}`); if (!v.pass && !args.baseline) throw new Error(`Step ${n} failed`); }
async function main() {
  await mkdir(STATE, { recursive: true }); await mkdir(SHOTS, { recursive: true }); await startServer();
  const first = await makeUser("w1");
  if (Object.values(await countsFor(first.id)).some(Boolean)) throw new Error("Fresh fixture has user rows before login");
  browser = await (await loadPlaywright()).chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver", reducedMotion: "reduce" });
  page = await ctx.newPage();
  page.on("pageerror", (e) => browserIssues.push(`pageerror:${safeErr(e)}`));
  page.on("console", (m) => { if (m.type() === "error") browserIssues.push(`console:${safeErr(m.text())}`); });
  page.on("requestfailed", (r) => browserIssues.push(`request:${r.url().replace(/[?#].*$/, "")}`));
  authPath = await signIn(page, first);
  await step(1, "sign in via /sign-in; capture / at commit and after 3 s", async () => {
    const t0 = Date.now(); await page.goto(`${ORIGIN}/`, { waitUntil: "commit" }); await page.screenshot({ path: shot(1) });
    const earlyMs = Date.now() - t0, earlyToday = (await role(page, "link", "Today").count()) > 0;
    await page.waitForTimeout(2800); const lateToday = (await role(page, "heading", "Today").count()) > 0;
    await page.screenshot({ path: shot(1, "onboarding-gate-late") }); const ob = await go(page, "/onboarding");
    await role(page, "heading", "Body").waitFor({ timeout: 8_000 }).catch(() => {}); const hasBody = /Body/.test(await txt(page));
    return { pass: authAccepted(authPath) && earlyMs <= 300 && !earlyToday && ob?.ok() === true && hasBody, screenshotDone: true,
      observation: `early=${earlyMs}ms chrome=${earlyToday}; 2.8s heading=${lateToday} onboarding=${hasBody}; `
        + `auth=${authPath}${authFallbackReason ? `; OTP=${authFallbackReason}` : ""}; issues=${browserIssues.slice(-3).join("|")}` };
  });
  await step(2, "complete five onboarding steps; count four canonical tables", async () => {
    await completeOnboarding(page);
    const counts = await countsFor(first.id, ["user_settings", "target_profiles", "health_samples", "constraint_profiles"]);
    return { pass: Object.values(counts).every((c) => c > 0), observation: `row counts ${JSON.stringify(counts)}` }; });
  let markedLabel = "", bananaLogged = false;
  await step(3, "open /; compare displayed kcal with target_profiles; count the empty slots", async () => {
    await go(page, "/"); await page.getByLabel("Today's progress").waitFor(); const gauge = await calorieOn(page);
    const tp = must("target profile", await admin.from("target_profiles").select("*").eq("user_id", first.id)
      .order("rev", { ascending: false }).limit(1).maybeSingle());
    const targets = [tp?.kcal_train, tp?.kcal_rest, tp?.training_macros?.kcal, tp?.rest_macros?.kcal].filter(Number.isFinite);
    const localFoods = await localFoodsCount(page), slots = await page.getByText("Nothing planned yet.", { exact: true }).count();
    await page.locator("#day-controls > summary").click();
    const water = await page.locator('button[aria-label^="Water:"]').count(), dayStrip = await role(page, "group", "Days", false).count();
    const expected = scheduledSlotCount(fixtureDayTypeFor(today(), TRAINING_WEEKDAYS));
    return { pass: targets.includes(gauge.target) && localFoods === 0 && slots === expected && water > 0 && dayStrip > 0,
      observation: `kcal=${gauge.target}; match=${targets.includes(gauge.target)}; foods=${localFoods}; `
        + `slots=${slots}/${expected}; water=${water}; strip=${dayStrip}` }; });
  await step(4, "open the first slot's log sheet; search banana; log one portion", async () => {
    const before = await calorieOn(page), opener = btn(page, "Log what you ate").first();
    if (!(await opener.count())) throw new Error("No 'Log what you ate' opener on Today");
    await opener.click(); await page.getByLabel("Search foods").fill("banana");
    const hit = page.locator("button").filter({ hasText: /banana/i }).first(); await hit.waitFor({ timeout: 8_000 }); await hit.click();
    const log = btn(page, /^Log it|^Add ·/).first(); await log.waitFor({ timeout: 8_000 });
    const label = await log.innerText(); await log.click();
    await poll(async () => /banana/i.test(await txt(page)), { timeout: 12_000 });
    const after = await poll(async () => { const g = await calorieOn(page); return g.consumed > before.consumed ? g : null; },
      { timeout: 12_000, interval: 250 });
    bananaLogged = after.consumed > before.consumed && /banana/i.test(await txt(page));
    return { pass: bananaLogged, observation: `banana visible; ${label}; kcal ${before.consumed}→${after.consumed}` }; });
  await step(5, "plan a slot with the coach; tick it; reload; query plan_days.eaten_slots", async () => {
    const reply = await planSlotWithCoach(page, COACH_PLAN_REQUEST); await go(page, "/");
    const tick = await tickFirstPlannedSlot(page, { admin, userId: first.id, date: today() });
    if (tick.missing) throw new Error(`no planned slot to tick after the coach turn; reply=${reply}`);
    markedLabel = tick.label;
    return { pass: tick.persisted && tick.onServer,
      observation: `tick "${tick.label}"→${tick.slotId}; reload=${tick.persisted}; `
        + `slots=${tick.keys.join(",") || "none"} (${tick.at ?? tick.error ?? "no eaten_at"}); reply=${reply.slice(0, 160)}` }; });
  await step(6, "open /week and read current-day status plus stat cards", async () => {
    const planned = await page.locator('button[aria-label^="Mark "]').count();
    const eaten = await page.locator('button[aria-label$=" not eaten"]').count();
    await go(page, "/week"); const cell = await weekCell(page, today()), text = await txt(page);
    const expected = eaten === planned ? "all done" : "partially done";
    return { pass: bananaLogged && planned > 0 && eaten > 0 && cell.status === expected,
      observation: `banana=${bananaLogged}; ${eaten}/${planned}; status=${cell.status || "missing"} (want ${expected}); `
        + `protein=${/hit-rate[^\n]*/i.exec(text)?.[0] ?? "missing"}; cal=${/average[^\n]*/i.exec(text)?.[0] ?? "missing"}` };
  });
  await step(7, "open /train and /settings; scan visible text and document titles", async () => {
    await go(page, "/train"); await poll(async () => (await txt(page)).trim().length > 0);
    const trainText = `${await page.title()}\n${await txt(page)}`;
    await go(page, "/settings"); await page.getByRole("heading", { level: 2, name: SETTINGS_SECTION_TITLES[0], exact: true })
      .waitFor({ timeout: 15_000 });
    const settingsText = `${await page.title()}\n${await txt(page)}`;
    const hits = [...new Set(`${trainText}\n${settingsText}`.match(/\b(?:Sasha|Devin|she|her)\b/gi) ?? [])];
    const miss = SETTINGS_SECTION_TITLES.filter((n) => !settingsText.includes(n));
    return { pass: !hits.length && !miss.length, observation: `train empty=${/Nothing here yet/.test(trainText)}; `
        + `missing=${miss.join(",") || "none"}; personal=${hits.join(",") || "none"}` }; });
  await step(8, "send one coach turn: What have I eaten so far today?", async () => {
    await go(page, "/coach"); const input = page.getByLabel("Message the coach"); await input.waitFor();
    const thread = page.locator('[aria-label="Conversation"]'), q = "What have I eaten so far today?";
    await input.fill(q); await btn(page, "Send").click();
    const replyText = async () => (await thread.innerText()).split(q).at(-1) ?? "";
    await poll(async () => /\S/.test(await replyText()) && !/…|Thinking/.test(await replyText()), { timeout: 90_000, interval: 250 });
    const reply = (await replyText()).trim(), bad = /colitis|gluten|dairy|apple|\b(?:Sasha|she|her)\b/i.test(reply);
    const ok = /banana/i.test(reply) && /logged|ate|eaten|already/i.test(reply);
    return { pass: !bad && ok, observation: `reply=${reply.slice(0, 500)}; neutral=${!bad}; banana+eaten=${ok}` }; });
  await step(9, "GET estimate and weekly-proposal jobs with local CRON_SECRET", async () => {
    const out = {};
    for (const n of ["estimate", "weekly-proposal"]) {
      const r = await fetch(`${ORIGIN}/api/jobs/${n}`, { headers: { Authorization: `Bearer ${cronSecret}` } });
      const j = await r.json().catch(() => ({}));
      out[n] = { status: r.status, ran: j.ran ?? null, skipped: j.skipped ?? null, errors: j.errors ?? null }; }
    const { job_runs } = await countsFor(first.id, ["job_runs"]);
    return { pass: Object.values(out).every((o) => o.status === 200 && o.errors === 0) && job_runs > 0,
      observation: `${JSON.stringify(out)}; job_runs=${job_runs}` }; });
  await step(10, "create second account; real sign-in; inspect Today, week and coach", async () => {
    const second = await makeUser("w1b");
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "America/Denver", reducedMotion: "reduce" });
    const p2 = await ctx2.newPage(), auth2 = await signIn(p2, second); await completeOnboarding(p2, true);
    const texts = []; for (const r of ["/", "/week", "/coach"]) { await go(p2, r); texts.push(await txt(p2)); }
    const localFoods = await localFoodsCount(p2), msgs = await p2.locator('[aria-label="Conversation"] p').count();
    const leak = /banana/i.test(texts.join("\n")) || (markedLabel && texts.join("\n").includes(markedLabel));
    await p2.screenshot({ path: shot(10), fullPage: true }); await ctx2.close();
    return { pass: authAccepted(auth2) && !leak && localFoods === 0 && msgs === 0, screenshotDone: true,
      observation: `auth=${auth2}; leak=${leak}; foods=${localFoods}; msgs=${msgs}` }; }); }
let fatal = null; try { await main(); } catch (e) { fatal = e; }
finally {
  await browser?.close().catch(() => {}); await cleanup().catch((e) => { fatal ??= e; });
  await stopServer().catch((e) => { fatal ??= e; });
  await writeFile(RECEIPT, markdownReceipt({ results, meta: { date: "2026-09-20", target: ORIGIN,
    authPath, cleanup: cleanupStatus, fixtureEmails: users.map((u) => u.email) } })); }
const verdict = fatal ? "FAIL" : verdictFor(results);
console.log(`VERDICT ${verdict}\nRECEIPT ${RECEIPT}`); if (fatal) console.error(`ERROR ${safeErr(fatal)}`);
process.exitCode = verdict === "PASS" ? 0 : 1;
