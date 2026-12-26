/** Browser helpers for the human path of JADOS replay (accessibility tree + visible UI only). */
import { setTimeout as sleep } from "node:timers/promises";
import { icsFacts } from "./jados-journey.lib.mjs";
import { magicLink } from "./jados-journey.stack.mjs";

export const ZONE = "America/Denver";
export const PROFILE = { feet: "5", inches: "6", birthYear: "1990", sex: "Female", weight: "150",
  activity: /^Light/, trainingDay: "Tue", goal: /^Maintain/, mealsPerDay: 3 };
export const collapse = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
export const stepOf = (c) => (id, path, title, input, expected) => ({ case: c, path, id, title, input, expected });
export const role = (p, r, name, exact = typeof name === "string") => p.getByRole(r, { name, exact });
export const btn = (page, name, exact = typeof name === "string") => role(page, "button", name, exact);
export const fld = (page, label, value) => page.getByLabel(label, { exact: true }).fill(String(value));
export const txt = (page, sel = "body") => page.locator(sel).innerText();
export const flat = async (page, sel = "body") => collapse(await txt(page, sel));
export const goto = (page, url, timeout = 60_000) => page.goto(url, { waitUntil: "domcontentloaded", timeout });
export const openAt = async (page, url, loc, settle = 1_500) => {
  await goto(page, url); await loc.waitFor({ timeout: 60_000 }); await sleep(settle); };
export async function newPhone(browser, issues) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: ZONE,
    reducedMotion: "reduce", acceptDownloads: true, locale: "en-US" });
  await ctx.addInitScript(() => {
    const rec = async (d) => { window.__sharedText = d?.text ?? null;
      window.__sharedFile = d?.files?.[0] ? await d.files[0].text() : null; };
    Object.defineProperty(navigator, "share", { configurable: true, value: rec });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true }); });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => issues.push(`pageerror ${String(e.message ?? e).slice(0, 160)}`));
  page.on("response", (r) => {
    if (r.status() === 429 || r.status() >= 500) issues.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`); });
  return { ctx, page }; }
export const tap = async (page, name, { exact = true, timeout = 15_000, settle = 900 } = {}) => {
  await btn(page, name, typeof name === "string" ? exact : false).first().click({ timeout }); await sleep(settle); };
export const visible = (page, name, timeout = 2_000) =>
  btn(page, name).first().waitFor({ state: "visible", timeout }).then(() => true, () => false);
async function hydrated(page, name, timeout = 60_000) {
  for (let end = Date.now() + timeout; Date.now() < end; await sleep(400))
    if (await visible(page, name, 1_000) && await page.evaluate(() => [...document.querySelectorAll("button")]
      .some((b) => Object.keys(b).some((k) => k.startsWith("__reactProps")))).catch(() => false)) return;
  throw new Error(`"${name}" never became interactive`); }
async function authWithMail(page, origin, email, trigger, submit, settle) {
  await goto(page, `${origin}/sign-in`, 120_000); await hydrated(page, trigger);
  if (trigger !== submit) await tap(page, trigger);
  await page.getByLabel("Email", { exact: true }).fill(email); const since = Date.now(); await tap(page, submit);
  const mail = await magicLink(email, since); const promisesCode = /link and a code/i.test(await page.locator("body").innerText());
  await goto(page, mail.url); await page.waitForURL((u) => !u.pathname.startsWith("/auth"), { timeout: 30_000 });
  await sleep(settle); return { landed: new URL(page.url()).pathname, hasCode: mail.hasCode, promisesCode }; }
export const signUp = (p, o, e) => authWithMail(p, o, e, "New here? Create an account", "Create account", 2_000);
export const signIn = async (p, o, e) =>
  (await authWithMail(p, o, e, "Send me a sign-in link", "Send me a sign-in link", 2_500)).landed;
export async function signOut(page, origin) {
  await goto(page, `${origin}/settings#account`); await hydrated(page, "Sign out");
  await tap(page, "Sign out", { settle: 1_500 });
  if (await visible(page, "Sign out anyway", 1_500)) await tap(page, "Sign out anyway", { settle: 1_500 });
  await page.waitForURL((u) => u.pathname.startsWith("/sign-in"), { timeout: 30_000 }).catch(() => {});
  return new URL(page.url()).pathname; }
export async function onboard(page, origin, p = PROFILE) {
  if (!new URL(page.url()).pathname.startsWith("/onboarding")) await goto(page, `${origin}/onboarding`);
  await hydrated(page, /^(Get started|Set my goal)$/); if (await visible(page, "Get started")) await tap(page, "Get started");
  await tap(page, "Set my goal");
  for (const [l, v] of [["Feet", p.feet], ["Inches", p.inches], ["Birth year", p.birthYear]])
    await page.getByLabel(l, { exact: true }).fill(v);
  await page.getByRole("combobox", { name: "Sex used in formula" }).click(); await sleep(400);
  await page.getByRole("option", { name: p.sex }).first().click();
  await page.getByLabel("Weight in pounds", { exact: true }).fill(p.weight);
  for (const s of ["Next", p.activity, p.trainingDay, "Next", "No, none of these", p.goal, "Next", "Next"]) await tap(page, s);
  await tap(page, "Next", { settle: 2_000 }); const plan = await page.locator("body").innerText();
  const kcal = [...plan.matchAll(/(Training|Rest)[^\d]{0,40}([\d,]{3,6})\s*kcal/g)].map((m) => `${m[1]} ${m[2]}`);
  let meals = Number((/Meals per day\D{0,40}(\d)/.exec(plan) ?? [])[1] ?? 0);
  for (let i = 0; i < 6 && meals > p.mealsPerDay; i += 1, meals -= 1) await tap(page, "Decrease Meals per day", { settle: 400 });
  for (let i = 0; i < 6 && meals && meals < p.mealsPerDay; i += 1, meals += 1)
    await tap(page, "Increase Meals per day", { settle: 400 });
  await tap(page, "Use this plan", { settle: 2_500 }); return { kcal, meals }; }
export async function skipOnboarding(page) {
  await hydrated(page, "Get started"); for (const s of ["Get started", "Set my goal"]) await tap(page, s);
  await tap(page, "Skip for now", { settle: 3_000 }); return new URL(page.url()).pathname; }
export async function todayFacts(page, origin, { reload = true } = {}) {
  if (reload || new URL(page.url()).pathname !== "/") await goto(page, `${origin}/`);
  const region = page.getByRole("region", { name: "Today's plan" }); await region.waitFor({ timeout: 30_000 }); await sleep(2_500);
  if (await visible(page, "Skip", 500)) await tap(page, "Skip");
  const tree = await region.ariaSnapshot(), body = await page.locator("body").innerText();
  const all = (re) => [...tree.matchAll(re)].map((m) => m[1]);
  return { slots: [...new Set(all(/\b(Meal \d+)\b/g))].sort(), titles: all(/heading "([^"]+)" \[level=3\]/g),
    planned: [...new Set([...all(/button "Mark eaten, (Meal \d+)"/g), ...all(/button "Eaten, (Meal \d+)\. Undo"/g)])].sort(),
    eaten: all(/button "Eaten, (Meal \d+)\. Undo"/g).sort(),
    kcalLogged: Number(((/Kcal logged\s*([\d,]+)/.exec(body) ?? [])[1] ?? "-1").replaceAll(",", "")) }; }
export async function planRecipe(page, recipe, meal, onPicker = async () => {}) {
  await tap(page, /^Plan( with JADOS)?$/, { settle: 2_500 });
  const header = btn(page, new RegExp(`^${recipe}`)).first();
  const card = page.getByRole("article").filter({ has: btn(page, new RegExp(`^${recipe}`)) }).first();
  if (await header.getAttribute("aria-expanded") !== "true") { await header.click({ timeout: 15_000 }); await sleep(1_200); }
  await btn(card, "Put it in a meal").click({ timeout: 15_000 }); await sleep(1_200);
  const slot = btn(card, new RegExp(`^${meal} `)).first();
  const label = collapse((await slot.getAttribute("aria-label")) ?? await slot.innerText());
  await slot.click(); await sleep(600); await slot.scrollIntoViewIfNeeded(); await onPicker();
  await btn(card, new RegExp(`in ${meal}, today`)).first().click({ timeout: 15_000 }); await sleep(3_000);
  return label; }
export async function markEaten(page, meal) {
  await tap(page, `Mark eaten, ${meal}`, { settle: 1_200 });
  if (await visible(page, "Confirm eaten amount", 3_000)) await tap(page, "Confirm eaten amount", { settle: 3_000 }); }
export const undoEaten = (page, meal) => tap(page, `Eaten, ${meal}. Undo`, { settle: 3_000 });
export async function swapOptions(page, meal) {
  await tap(page, `Swap ${meal}`, { settle: 2_500 });
  const tree = await page.getByRole("region", { name: `Swap ${meal}` }).ariaSnapshot().catch(() => "");
  return { options: [...tree.matchAll(/button "([^"]+)"/g)].map((m) => m[1]).filter((n) => !["Close", "Edit this meal"].includes(n)),
    status: (/paragraph: (No close matches[^\n]*)/.exec(tree) ?? [])[1] ?? null, tree }; }
export async function openSettings(page, origin) {
  await goto(page, `${origin}/settings#schedule`); await hydrated(page, "More meals");
  for (const row of [/^Connections/, /^Account/]) await tap(page, row); await sleep(1_500); }
export const settingsStatus = async (page, heading) =>
  collapse(await page.getByRole("heading", { name: heading, exact: true }).locator("xpath=..").innerText().catch(() => ""));
export const syncLine = async (page) =>
  (await page.getByRole("region", { name: "Sync", exact: true }).locator("p[aria-live]").innerText()).trim();
export async function withPreviewWatch(page, action) {
  let seen = null;
  const poll = (async () => {
    for (let i = 0; i < 20 && !seen; i += 1, await sleep(150)) {
      const d = await page.getByRole("dialog").count().catch(() => 0);
      const a = await page.getByRole("alertdialog").count().catch(() => 0);
      const text = await page.locator("body").innerText().catch(() => "");
      if (d + a > 0 || /affected dates|these dates|preview|from (today|tomorrow) on|starting today/i.test(text))
        seen = `${d} dialog(s), ${a} alertdialog(s)`; }
  })(); await action(); await poll; return seen; }
export async function calendarExport(page) {
  await page.evaluate(() => { window.__sharedFile = null; }); await tap(page, "Add to Calendar", { settle: 2_500 });
  return { file: Boolean(await page.evaluate(() => window.__sharedFile)),
    status: await settingsStatus(page, "Calendar reminders"), ...icsFacts((await page.evaluate(() => window.__sharedFile)) ?? "") }; }
export async function createTokenInSettings(page, label) {
  await tap(page, /^Personal MCP tokens/, { settle: 800 }); await tap(page, "New token", { settle: 800 });
  await page.getByLabel("Token name", { exact: true }).fill(label); await tap(page, "Create token", { settle: 2_000 });
  const raw = (await page.getByRole("dialog", { name: "Copy your token" }).locator("code").innerText()).trim();
  await tap(page, "Done", { settle: 800 }); return raw; }
export async function revokeTokenInSettings(page) {
  await tap(page, "Revoke", { settle: 800 }); await tap(page, "Revoke now", { settle: 2_000 });
  return collapse(await page.getByRole("region", { name: "Other AI apps" }).innerText()); }
