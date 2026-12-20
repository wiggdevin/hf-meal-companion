import { redact } from "./jados-journey.lib.mjs";
import { loadPlaywright, MAILPIT, poll } from "./jados-journey.stack.mjs";

export { loadPlaywright, poll, redact };
export const WALK_TITLES = ["onboarding gate", "onboarding writes", "first Today", "log banana", "eaten reload",
  "week and strip", "body and settings", "coach context", "jobs", "cross-account isolation"];
export const WALK_HYPOTHESES = [
  "components/AuthGate.tsx:98-121 renders children before its onboarding effect redirects.",
  "lib/profile/onboarding-client.ts:147-165 owns the four onboarding writes.",
  "design §2.1-2.3: zero-food account draws one empty card per scheduled slot (lib/resolve.ts, SlotCard.tsx).",
  "design §2.2: empty slot 'Log what you ate' opens LogFoodSheet preselected (SlotCard.tsx:167-168).",
  "design §3.1-3.6/C3: tick writes plan_days.eaten_slots and reloads back (SlotCard.tsx, plan-day-client.ts).",
  "app/week/page.tsx:97-99 and :134-135 resolve the local store and gate stat copy.",
  "app/layout.tsx:13-20 owns person-specific metadata; app/settings/page.tsx mounts sections.",
  "lib/coach/prompt.ts:59-105 and lib/server/day-context.ts:152-176 build the coach context.",
  "lib/server/jobs.ts:31-35 selects job users from user_settings.",
  "lib/server/day-context.ts:152-176 contains the known unscoped legacy reads.", ];
export const WALK_USER_TABLES = (
  "ai_calls api_tokens change_log change_seq client_timings coach_intent_events coach_messages coach_threads "
  + "constraint_profiles daily_health daily_totals duplicate_groups expenditure_estimates favorites_foods "
  + "favorites_meals favorites_recipes food_facets food_membership_revisions gut_log health_samples "
  + "health_source_status health_sources ingest_events job_runs log_entries media_objects oauth_states "
  + "plan_days recipes target_profiles target_proposals user_food_prefs user_foods user_settings water_log weigh_ins"
).split(" ");
export const LOCAL_NO_OTP = "Local sign-in email contains a link but no numeric OTP";
export const SLOT_ID_BY_LABEL = { Coffee: "coffee", "Pre-training carbs": "pouches-pre",
  "Post-training refuel": "post-refuel", "Meal 1": "meal-1", "Meal 2": "meal-2", "Meal 3": "meal-3",
  "Hot chocolate": "hot-chocolate" };
export const TICK = 'button[aria-label^="Mark "][aria-label$=" eaten"]:not([aria-label*=" not eaten"])';
export const SLOT_ORDER = {
  "training-10": ["coffee", "pouches-pre", "meal-1", "meal-2", "meal-3"],
  "training-7-fasted": ["coffee", "post-refuel", "meal-1", "meal-2", "meal-3"],
  rest: ["coffee", "meal-1", "meal-2", "meal-3", "hot-chocolate"], };
export const SETTINGS_SECTION_TITLES = ["Your details", "Health connections", "Goals & targets",
  "Water", "Schedule & reminders", "Data & account"];
const WEEKDAYS = "Mon Tue Wed Thu Fri Sat Sun".split(" "); const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const ACTION_KEY = "smc:coach-action:", ACTION_INDEX = "smc:coach-action:index";
const URL_RE = /https?:\/\/[^\s"'<>()]+/gi, EMAIL_RE = /[^\s"'<>()@,;]+@[^\s"'<>()@,;]+\.[A-Za-z]{2,}/g;
export function parseArgs(argv) {
  const unknown = argv.filter((a) => a !== "--baseline");
  if (unknown.length) throw new Error(`Unknown argument: ${unknown.join(" ")}`);
  return { baseline: argv.includes("--baseline") }; }
export function assertLocalSupabase(raw) {
  if (!raw) throw new Error("SUPABASE_TEST_URL is missing");
  let u; try { u = new URL(raw); } catch { throw new Error("SUPABASE_TEST_URL is invalid"); }
  if (u.protocol !== "http:" || u.hostname !== "127.0.0.1")
    throw new Error(`Refusing non-local Supabase host: ${u.hostname || "unknown"}`); }
export const verdictFor = (results, expected = 10) =>
  results.length === expected && results.every((r) => r.status === "PASS") ? "PASS" : "FAIL";
export function otpInMessage(body, email) {
  const addr = String(email ?? "").trim(); let text = String(body ?? "");
  if (addr) text = text.split(addr).join(" ").replace(new RegExp(addr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), " ");
  return text.replace(URL_RE, " ").replace(EMAIL_RE, " ").replace(/<[^>]*>/g, " ").match(/\b\d{6,8}\b/g)?.at(-1) ?? null; }
export async function otpFor(email) {
  const urls = [`${MAILPIT}/api/v1/mailbox/${encodeURIComponent(email.split("@")[0])}`,
    `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`];
  return poll(async () => {
    for (const url of urls) {
      const res = await fetch(url); if (!res.ok) continue; const msgs = (await res.json()).messages ?? []; if (!msgs.length) continue;
      let bodies = "";
      for (const m of msgs) {
        bodies += `\n${m.Subject ?? ""}\n${m.Snippet ?? ""}`;
        const d = await fetch(`${MAILPIT}/api/v1/message/${m.ID}`); if (!d.ok) continue;
        const full = await d.json(); bodies += `\n${full.Subject ?? ""}\n${full.Text ?? ""}\n${full.HTML ?? ""}`; }
      const code = otpInMessage(bodies, email); if (code) return code; throw new Error(LOCAL_NO_OTP); }
    return null;
  }, { timeout: 10_000, interval: 250 }); }
export const waitForReact = (page, text) => page.waitForFunction((t) => {
  const b = [...document.querySelectorAll("button")].find((n) => n.textContent?.includes(t));
  return !!b && Reflect.ownKeys(b).some((k) => String(k).startsWith("__reactProps"));
}, text);
export const slotIdFromTickLabel = (l) =>
  SLOT_ID_BY_LABEL[String(l ?? "").replace(/^Mark\s+/, "").replace(/\s+(?:not\s+)?eaten$/, "")] ?? null;
export async function calorieOn(page) {
  const label = await page.locator('[role="img"][aria-label^="Calories:"]').first().getAttribute("aria-label");
  const nums = label?.match(/[\d,]+/g)?.map((n) => Number(n.replaceAll(",", ""))) ?? [];
  return { consumed: nums[0] ?? null, target: nums[1] ?? null, label }; }
export function fixtureDayTypeFor(dateIso, wd) {
  const [y, m, d] = dateIso.split("-").map(Number), dow = new Date(y, m - 1, d).getDay();
  return !wd?.length || !wd.includes(dow) ? "rest" : dow === 3 ? "training-7-fasted" : "training-10"; }
export const scheduledSlotCount = (t) => SLOT_ORDER[t]?.length ?? 0;
export async function weekCell(page, dateIso) {
  const [y, m, d] = dateIso.split("-").map(Number);
  const prefix = `${WEEKDAYS[(new Date(y, m - 1, d).getDay() + 6) % 7]} ${d} ${MONTHS[m - 1]}, `;
  const label = await page.locator(`[role="list"][aria-label="This week"] a[aria-label^="${prefix}"]`).first()
    .getAttribute("aria-label", { timeout: 15_000 }).catch(() => null);
  return { label, status: label?.startsWith(prefix) ? label.slice(prefix.length) : "" }; }
const copy = async (p, sel, lim = 400) => ((await p.locator(sel).innerText().catch(() => ""))
  || (await p.locator("body").innerText().catch(() => ""))).replaceAll("\n", " ").slice(0, lim);
const appliedCount = (p) => p.evaluate(([k, idx]) => {
  try {
    const ids = JSON.parse(localStorage.getItem(idx) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => {
      try { return JSON.parse(localStorage.getItem(`${k}${id}`) ?? "null")?.status === "applied"; } catch { return false; }
    }).length : 0;
  } catch { return 0; }
}, [ACTION_KEY, ACTION_INDEX]);
async function settleCoachWrites(page) {
  const cards = page.getByRole("button", { name: /^Put it in / }), before = await appliedCount(page); let tapped = "";
  if (await cards.count()) {
    const m1 = page.getByRole("button", { name: /^Put it in breakfast/ }).first();
    const target = (await m1.count()) ? m1 : cards.first();
    tapped = (await target.innerText()).trim().replaceAll("\n", " "); await target.click(); }
  await poll(async () => (await page.getByText(/Applying/).count()) === 0 && (!tapped || (await appliedCount(page)) > before),
    { timeout: 20_000, interval: 250 }).catch(async () => {
    const alert = (await page.locator('[role="alert"]').count())
      ? (await page.locator('[role="alert"]').first().innerText()).trim().replaceAll("\n", " ").slice(0, 160) : "";
    throw new Error(`${tapped || "the coach's own action"} did not apply${alert ? `: ${alert}` : ""}`); });
  return tapped ? `applied ${tapped}` : before > 0 ? "an earlier coach action was already applied" : "no composed card to apply"; }
export async function planSlotWithCoach(page, request) {
  await page.getByRole("button", { name: "Plan with the coach" }).first().click();
  await page.waitForURL((u) => u.pathname === "/coach", { timeout: 10_000 }); const input = page.getByLabel("Message the coach");
  if (!(await input.waitFor({ timeout: 10_000 }).then(() => true, () => false)))
    throw new Error(`the coach has no composer: ${await copy(page, '[aria-label="Conversation"]', 160)}`);
  if (!(await input.inputValue()).trim()) await input.fill(request);
  await page.getByRole("button", { name: "Send" }).click();
  await poll(async () => (await page.locator('[aria-label="Conversation"] p').count()) >= 2,
    { timeout: 60_000, interval: 250 }).catch(async () => {
    throw new Error(`the coach turn never answered: ${await copy(page, '[aria-label="Conversation"]')}`); });
  return `${(await page.locator('[aria-label="Conversation"] p').last().innerText()).slice(0, 400)} [${await settleCoachWrites(page)}]`;
}
export async function tickFirstPlannedSlot(page, { admin, userId, date, timeout = 20_000 }) {
  if (!(await poll(async () => page.locator(TICK).count(), { timeout: 30_000, interval: 250 }).catch(() => 0)))
    return { missing: true, label: "", slotId: null, persisted: false, onServer: false, keys: [] };
  const mark = page.locator(TICK).first(), label = (await mark.getAttribute("aria-label")) ?? "";
  const slotId = slotIdFromTickLabel(label); await mark.click();
  const server = await poll(async () => {
    const res = await admin.from("plan_days").select("eaten_slots").eq("user_id", userId).eq("local_date", date).maybeSingle();
    if (res.error) throw new Error(`plan day: ${res.error.message}`);
    const row = res.data?.eaten_slots?.[slotId ?? ""];
    return row?.eaten_at ? { at: row.eaten_at, keys: Object.keys(res.data.eaten_slots ?? {}) } : null;
  }, { timeout, interval: 250 }).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
  await page.reload({ waitUntil: "domcontentloaded" });
  const persisted = await poll(async () => page.locator(`button[aria-label="${label.replace(" eaten", " not eaten")}"]`).count(),
    { timeout: 8_000 }).then(Boolean, () => false);
  return { missing: false, label, slotId, persisted, onServer: slotId !== null && Boolean(server.at),
    keys: server.keys ?? [], at: server.at, error: server.error }; }
export const markdownReceipt = ({ results, meta }) => [
  "# W1 baseline — brand-new account walkthrough", "", `Date: ${meta.date}`,
  `Target: \`${meta.target}\` (local Docker Supabase only)`, `Auth path: ${meta.authPath}`,
  `Fixture emails: ${meta.fixtureEmails.join(", ")}`, `Cleanup: ${meta.cleanup}`, "",
  ...results.flatMap((r) => [`## Step ${r.step} — ${r.title}`, "", `Command: \`${r.command}\``, "",
    `Observation: ${r.observation}`, "", `Result: **${r.status}**`, "",
    `Hypothesis: ${r.hypothesis}`, "", `Screenshot: \`${r.screenshot}\``, ""]),
  "## Summary", "", "| Step | Result | Hypothesis |", "|---:|:---:|---|",
  ...results.map((r) => `| ${r.step} | ${r.status} | ${r.hypothesis.replaceAll("|", "\\|")} |`),
  "", `**VERDICT: ${verdictFor(results)}**`, "",
].join("\n");
