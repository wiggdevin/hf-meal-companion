/**
 * Browser helpers for the human path: the taps a person makes, and facts read back from the
 * accessibility tree. No helper reads app internals; everything comes from what a person sees.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { icsFacts } from "./jados-journey.lib.mjs";
import { magicLink } from "./jados-journey.stack.mjs";

export const ZONE = "America/Denver";
export const PROFILE = { feet: "5", inches: "6", birthYear: "1990", sex: "Female", weight: "150",
  activity: /^Light/, trainingDay: "Tue", goal: /^Maintain/, mealsPerDay: 3 };

export async function newPhone(browser, issues) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: ZONE,
    reducedMotion: "reduce", acceptDownloads: true, locale: "en-US" });
  // A headless browser freezes on the native share sheet, so a recorder stands in for it: it
  // accepts the share and keeps the file or the text the app handed over.
  await ctx.addInitScript(() => {
    const record = async (data) => { window.__sharedText = data?.text ?? null;
      window.__sharedFile = data?.files?.[0] ? await data.files[0].text() : null; };
    Object.defineProperty(navigator, "share", { configurable: true, value: record });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => issues.push(`pageerror ${String(e.message ?? e).slice(0, 160)}`));
  page.on("response", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.status() === 429 || r.status() >= 500) issues.push(`${r.status()} ${r.request().method()} ${path}`);
  });
  return { ctx, page };
}

export async function tap(page, name, { exact = true, timeout = 15_000, settle = 900 } = {}) {
  const target = typeof name === "string" ? page.getByRole("button", { name, exact }) : page.getByRole("button", { name });
  await target.first().click({ timeout });
  await sleep(settle);
}

export async function visible(page, name, timeout = 2_000) {
  const target = typeof name === "string" ? page.getByRole("button", { name, exact: true }) : page.getByRole("button", { name });
  try { await target.first().waitFor({ state: "visible", timeout }); return true; } catch { return false; }
}

async function hydrated(page, name, timeout = 60_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await visible(page, name, 1_000)) {
      // A click before hydration is lost; React marks hydrated buttons with its props key.
      const ok = await page.evaluate(() => [...document.querySelectorAll("button")]
        .some((b) => Object.keys(b).some((k) => k.startsWith("__reactProps")))).catch(() => false);
      if (ok) return;
    }
    await sleep(400);
  }
  throw new Error(`"${name}" never became interactive`);
}

/** The real create-account flow: the email form, then the link from the local mail catcher. */
export async function signUp(page, origin, email) {
  await page.goto(`${origin}/sign-in`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await hydrated(page, "New here? Create an account");
  await tap(page, "New here? Create an account");
  await page.getByLabel("Email", { exact: true }).fill(email);
  const since = Date.now();
  await tap(page, "Create account");
  const mail = await magicLink(email, since);
  // A promise, not the optional "Use the code instead" control the page always offers.
  const promisesCode = /link and a code/i.test(await page.locator("body").innerText());
  await page.goto(mail.url, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => !u.pathname.startsWith("/auth"), { timeout: 30_000 });
  await sleep(2_000);
  return { landed: new URL(page.url()).pathname, hasCode: mail.hasCode, promisesCode };
}

export async function signIn(page, origin, email) {
  await page.goto(`${origin}/sign-in`, { waitUntil: "domcontentloaded" });
  await hydrated(page, "Send me a sign-in link");
  await page.getByLabel("Email", { exact: true }).fill(email);
  const since = Date.now();
  await tap(page, "Send me a sign-in link");
  const mail = await magicLink(email, since);
  await page.goto(mail.url, { waitUntil: "domcontentloaded" });
  await page.waitForURL((u) => !u.pathname.startsWith("/auth"), { timeout: 30_000 });
  await sleep(2_500);
  return new URL(page.url()).pathname;
}

export async function signOut(page, origin) {
  await page.goto(`${origin}/settings`, { waitUntil: "domcontentloaded" });
  await hydrated(page, "Sign out");
  await tap(page, "Sign out", { settle: 1_500 });
  if (await visible(page, "Sign out anyway", 1_500)) await tap(page, "Sign out anyway", { settle: 1_500 });
  await page.waitForURL((u) => u.pathname.startsWith("/sign-in"), { timeout: 30_000 }).catch(() => {});
  return new URL(page.url()).pathname;
}

/** Onboarding with the fixed synthetic profile; stops on the optional Apple Health offer. */
export async function onboard(page, origin, profile = PROFILE) {
  if (!new URL(page.url()).pathname.startsWith("/onboarding")) {
    await page.goto(`${origin}/onboarding`, { waitUntil: "domcontentloaded" });
  }
  await hydrated(page, /^(Get started|Set my goal)$/);
  if (await visible(page, "Get started")) await tap(page, "Get started");
  await tap(page, "Set my goal");
  await page.getByLabel("Feet", { exact: true }).fill(profile.feet);
  await page.getByLabel("Inches", { exact: true }).fill(profile.inches);
  await page.getByLabel("Birth year", { exact: true }).fill(profile.birthYear);
  await page.getByRole("combobox", { name: "Sex used in formula" }).click();
  await sleep(400);
  await page.getByRole("option", { name: profile.sex }).first().click();
  await page.getByLabel("Weight in pounds", { exact: true }).fill(profile.weight);
  await tap(page, "Next");
  await tap(page, profile.activity);
  await tap(page, profile.trainingDay);
  await tap(page, "Next");
  await tap(page, "No, none of these");
  await tap(page, profile.goal);
  await tap(page, "Next");
  await tap(page, "Next");
  await tap(page, "Next", { settle: 2_000 });
  const plan = await page.locator("body").innerText();
  const kcal = [...plan.matchAll(/(Training|Rest)[^\d]{0,40}([\d,]{3,6})\s*kcal/g)].map((m) => `${m[1]} ${m[2]}`);
  let meals = Number((/Meals per day\D{0,40}(\d)/.exec(plan) ?? [])[1] ?? 0);
  for (let i = 0; i < 6 && meals > profile.mealsPerDay; i += 1) { await tap(page, "Decrease Meals per day", { settle: 400 }); meals -= 1; }
  for (let i = 0; i < 6 && meals && meals < profile.mealsPerDay; i += 1) { await tap(page, "Increase Meals per day", { settle: 400 }); meals += 1; }
  await tap(page, "Use this plan", { settle: 2_500 });
  return { kcal, meals };
}

/** "Skip for now" on the first question: the account has no profile and so no targets. */
export async function skipOnboarding(page) {
  await hydrated(page, "Get started");
  await tap(page, "Get started");
  await tap(page, "Set my goal");
  await tap(page, "Skip for now", { settle: 3_000 });
  return new URL(page.url()).pathname;
}

/** Today's plan as a person reads it. */
export async function todayFacts(page, origin, { reload = true } = {}) {
  if (reload || !new URL(page.url()).pathname.match(/^\/$/)) await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
  const region = page.getByRole("region", { name: "Today's plan" });
  await region.waitFor({ timeout: 30_000 });
  await sleep(2_500);
  if (await visible(page, "Skip", 500)) await tap(page, "Skip");
  const tree = await region.ariaSnapshot();
  const body = await page.locator("body").innerText();
  const all = (re) => [...tree.matchAll(re)].map((m) => m[1]);
  return {
    slots: [...new Set(all(/\b(Meal \d+)\b/g))].sort(),
    titles: all(/heading "([^"]+)" \[level=3\]/g),
    planned: [...new Set([...all(/button "Mark eaten, (Meal \d+)"/g), ...all(/button "Eaten, (Meal \d+)\. Undo"/g)])].sort(),
    eaten: all(/button "Eaten, (Meal \d+)\. Undo"/g).sort(),
    kcalLogged: Number(((/Kcal logged\s*([\d,]+)/.exec(body) ?? [])[1] ?? "-1").replaceAll(",", "")),
  };
}

/** Plan sheet → the named recipe's own card → meal picker. Returns how the picker labels the slot. */
export async function planRecipe(page, recipe, meal, onPicker = async () => {}) {
  await tap(page, /^Plan( with JADOS)?$/, { settle: 2_500 });
  const header = page.getByRole("button", { name: new RegExp(`^${recipe}`) }).first();
  const card = page.getByRole("article").filter({ has: page.getByRole("button", { name: new RegExp(`^${recipe}`) }) }).first();
  // The first recipe that fits opens by itself, so the card is opened only when it is closed.
  if (await header.getAttribute("aria-expanded") !== "true") { await header.click({ timeout: 15_000 }); await sleep(1_200); }
  await card.getByRole("button", { name: "Put it in a meal", exact: true }).click({ timeout: 15_000 });
  await sleep(1_200);
  const slot = card.getByRole("button", { name: new RegExp(`^${meal} `) }).first();
  const label = ((await slot.getAttribute("aria-label")) ?? (await slot.innerText())).replace(/\s+/g, " ").trim();
  await slot.click();
  await sleep(600);
  await slot.scrollIntoViewIfNeeded();
  await onPicker();
  await card.getByRole("button", { name: new RegExp(`in ${meal}, today`) }).first().click({ timeout: 15_000 });
  await sleep(3_000);
  return label;
}

export async function markEaten(page, meal) {
  await tap(page, `Mark eaten, ${meal}`, { settle: 1_200 });
  if (await visible(page, "Confirm eaten amount", 3_000)) await tap(page, "Confirm eaten amount", { settle: 3_000 });
}

export async function undoEaten(page, meal) {
  await tap(page, `Eaten, ${meal}. Undo`, { settle: 3_000 });
}

/** Opens Swap for one meal and reports what it offers; closes it again. */
export async function swapOptions(page, meal) {
  await tap(page, `Swap ${meal}`, { settle: 2_500 });
  const sheet = page.getByRole("region", { name: `Swap ${meal}` });
  const tree = await sheet.ariaSnapshot().catch(() => "");
  const options = [...tree.matchAll(/button "([^"]+)"/g)].map((m) => m[1]).filter((n) => !["Close", "Edit this meal"].includes(n));
  const status = (/paragraph: (No close matches[^\n]*)/.exec(tree) ?? [])[1] ?? null;
  return { options, status, tree };
}

export async function openSettings(page, origin) {
  await page.goto(`${origin}/settings`, { waitUntil: "domcontentloaded" });
  await hydrated(page, "More meals");
  await sleep(1_500);
}

export async function settingsStatus(page, heading) {
  const group = page.getByRole("heading", { name: heading, exact: true }).locator("xpath=..");
  return (await group.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
}

/** The line under the account email: what the app says about the last sync. */
export async function syncLine(page) {
  return (await page.getByRole("region", { name: "Sync", exact: true }).locator("p[aria-live]").innerText()).trim();
}

/** Watches for anything that reads as a preview or confirmation while `action` runs. */
export async function withPreviewWatch(page, action) {
  let seen = null;
  const poll = (async () => {
    for (let i = 0; i < 20 && !seen; i += 1) {
      const dialogs = await page.getByRole("dialog").count().catch(() => 0);
      const alerts = await page.getByRole("alertdialog").count().catch(() => 0);
      const text = await page.locator("body").innerText().catch(() => "");
      if (dialogs + alerts > 0 || /affected dates|these dates|preview|from (today|tomorrow) on|starting today/i.test(text)) seen = `${dialogs} dialog(s), ${alerts} alertdialog(s)`;
      await sleep(150);
    }
  })();
  await action();
  await poll;
  return seen;
}

/** Taps "Add to Calendar" and reads the calendar file the app hands to the share sheet. */
export async function calendarExport(page) {
  await page.evaluate(() => { window.__sharedFile = null; });
  await tap(page, "Add to Calendar", { settle: 2_500 });
  const text = await page.evaluate(() => window.__sharedFile);
  const status = await settingsStatus(page, "Calendar reminders");
  return { file: Boolean(text), status, ...icsFacts(text ?? "") };
}

/** Creates a personal token in Settings and returns the raw value the dialog shows once. */
export async function createTokenInSettings(page, label) {
  await tap(page, /^Personal MCP tokens/, { settle: 800 });
  await tap(page, "New token", { settle: 800 });
  await page.getByLabel("Token name", { exact: true }).fill(label);
  await tap(page, "Create token", { settle: 2_000 });
  const raw = (await page.getByRole("dialog", { name: "Copy your token" }).locator("code").innerText()).trim();
  await tap(page, "Done", { settle: 800 });
  return raw;
}

export async function revokeTokenInSettings(page) {
  await tap(page, "Revoke", { settle: 800 });
  await tap(page, "Revoke now", { settle: 2_000 });
  const region = page.getByRole("region", { name: "AI Connectors & MCP" });
  return (await region.innerText()).replace(/\s+/g, " ").trim();
}
