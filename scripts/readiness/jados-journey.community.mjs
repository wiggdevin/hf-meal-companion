/**
 * Journey A8 (plan "Make recipes and community useful"): join, save a creator's meal under my own
 * rules, join a club, block a member and take back a post. Profile and post text needs a model
 * check, and no model spend is authorized, so the join itself must be refused and leave nothing
 * public; the profiles and posts of the later steps are then written straight into the local stack.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { McpClient, mintToken, missingIntents } from "./jados-journey.agent.mjs";
import { sql, sqlJson } from "./jados-journey.stack.mjs";

const step = (id, path, title, input, expected) => ({ case: "A8", path, id, title, input, expected });
const CLUB = "High-Protein Recipes";
/** What only the creator may see. None of it may reach another member. */
export const PRIVATE = { birthDate: "1990-03-17", reviewNote: "a8-private-marker" };

/** Two meals of plain whole foods (a packaged food waits for a model check); the second holds the food the viewer later avoids. */
export const CREATOR_POSTS = [
  { caption: "A8 fruit before work", title: "A8 banana bowl", ingredients: [{ name: "Strawberries", grams: 150 }, { name: "Banana", grams: 120 }] },
  { caption: "A8 berries after a run", title: "A8 blueberry bowl", ingredients: [{ name: "Strawberries", grams: 150 }, { name: "Blueberries", grams: 100 }] },
];
export const AVOIDED = "blueberries";
export const OWN_POST = { caption: "A8 my own post", title: "A8 own rice", ingredients: [{ name: "White rice, cooked", grams: 150 }] };

/** What A8 would need as agent tools. Names are guesses, as in INTENT_TOOLS. */
export const COMMUNITY_INTENTS = {
  "read the community feed": ["get_community_feed", "list_community_posts"],
  "save a community recipe": ["save_community_recipe", "save_post_recipe"],
  "adapt a recipe to my rules": ["adapt_recipe"],
  "join a club": ["join_circle", "join_club"],
  "block a member": ["block_member"],
  "withdraw my post": ["withdraw_post", "retract_post"],
};

function uid(id) {
  if (!/^[0-9a-f-]{36}$/.test(id ?? "")) throw new Error("not a uuid");
  return `'${id}'`;
}

/** The fields of a feed answer that name someone's private data, by key or by value. */
export function privateLeaks(payload, { email, userId }) {
  const text = JSON.stringify(payload ?? null);
  const keys = ["user_id", "userId", "email", "birth", "weight_lb", "weightLb", "adult_verified"];
  return [...keys.filter((k) => new RegExp(`"[^"]*${k}[^"]*":`).test(text)).map((k) => `key ${k}`),
    ...(email && text.includes(email) ? ["email"] : []), ...(userId && text.includes(userId) ? ["account id"] : []),
    ...Object.entries(PRIVATE).filter(([, v]) => text.includes(v)).map(([k]) => k)];
}

/** Writes one member (account row, public profile) for an existing local fixture user. */
function seedMember(h, userId, handle, name) {
  const profile = randomUUID();
  sql(h.stack, `insert into public.social_accounts (user_id, public_profile_id, adult_verified, adult_birth_date, adult_verified_at, tribe, social_opted_in)
    values (${uid(userId)}, '${profile}', true, '${PRIVATE.birthDate}', now(), 'sweet', true)
    on conflict (user_id) do update set public_profile_id = excluded.public_profile_id, adult_verified = true,
      adult_birth_date = excluded.adult_birth_date, adult_verified_at = now(), tribe = 'sweet', social_opted_in = true;
    insert into social.profiles (public_profile_id, user_id, handle, display_name, tribe, is_adult, is_active)
    values ('${profile}', ${uid(userId)}, '${handle}', '${name}', 'sweet', true, true)`);
  return profile;
}

/** Per 100 g. The local stack has no food catalogue, so the viewer's admitted foods are their own. */
export const VIEWER_FOODS = [
  { name: "Strawberries", role: "carb", per100g: { protein: 0.7, carbohydrate: 7.7, fat_total: 0.3, energy_kcal: 32 } },
  { name: "Banana", role: "carb", per100g: { protein: 1.1, carbohydrate: 22.8, fat_total: 0.3, energy_kcal: 89 } },
  { name: "Blueberries", role: "carb", per100g: { protein: 0.7, carbohydrate: 14.5, fat_total: 0.3, energy_kcal: 57 } },
];

/** Writes the viewer's own foods and marks each Favored, which admits them in a closed food world. */
export function seedFoods(h, userId) {
  for (const food of VIEWER_FOODS) {
    sql(h.stack, `with f as (insert into public.user_foods (user_id, name, kind, per_100g)
        values (${uid(userId)}, '${food.name}', 'custom', '${JSON.stringify(food.per100g)}'::jsonb) returning id),
      r as (insert into public.food_refs (kind, user_food_id) select 'user', id from f returning id)
      select id from r`);
    sql(h.stack, `insert into public.user_food_prefs (user_id, food_ref_id, status, role)
      select ${uid(userId)}, r.id, 'eats', '${food.role}' from public.food_refs r join public.user_foods f on f.id = r.user_food_id
      where f.user_id = ${uid(userId)} and f.name = '${food.name}'`);
  }
}

function seedPost(h, profile, post) {
  const payload = JSON.stringify({ title: post.title, kcal: null, proteinG: null, carbsG: null, fatG: null, ingredients: post.ingredients, steps: [] });
  return sql(h.stack, `with p as (insert into social.posts (author_profile_id, kind, caption, tribe, tags, recipe_payload, status, spectrum_score)
    values (${uid(profile)}, 'recipe', '${post.caption}', 'sweet', '{}', '${payload}'::jsonb, 'published', 90) returning id) select id from p`);
}

async function createCreator(h) {
  const email = h.accounts.H.email.replace("@", "-creator@");
  const res = await fetch(`${h.stack.url}/auth/v1/admin/users`, { method: "POST",
    headers: { apikey: h.stack.serviceKey, Authorization: `Bearer ${h.stack.serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true, user_metadata: { note: PRIVATE.reviewNote } }) });
  if (!res.ok) throw new Error(`creator account ${res.status}`);
  return { email, id: h.userId(email) };
}

const community = (h, userId) => sqlJson(h.stack, `select json_build_object(
  'member', (select count(*) from social.profiles where user_id = ${uid(userId)}),
  'opted_in', (select coalesce(bool_or(social_opted_in), false) from public.social_accounts where user_id = ${uid(userId)}),
  'clubs', (select coalesce(json_agg(c.slug order by c.slug), '[]') from social.circle_members m
    join social.circles c on c.id = m.circle_id join social.profiles p using (public_profile_id) where p.user_id = ${uid(userId)}),
  'blocks', (select count(*) from social.blocks b join social.profiles p on p.public_profile_id = b.blocker_profile_id where p.user_id = ${uid(userId)}),
  'saved', (select coalesce(json_agg(json_build_object('name', r.name, 'items', (select count(*) from recipe_items i
      join recipe_revisions v on v.id = i.recipe_revision_id where v.recipe_id = r.id)) order by r.name), '[]')
    from recipes r where r.user_id = ${uid(userId)} and r.deleted_at is null and r.name like 'A8 %'),
  'own_posts', (select coalesce(json_agg(o.status order by o.status), '[]') from social.posts o
    join social.profiles p on p.public_profile_id = o.author_profile_id where p.user_id = ${uid(userId)}))`);

async function openFeed(page, origin) {
  await page.goto(`${origin}/community`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByRole("main").first().waitFor({ timeout: 30_000 });
  await page.locator("article.feed-post").first().waitFor({ timeout: 30_000 }).catch(() => {});
  await sleep(1_500);
  return (await page.locator("body").innerText()).replace(/\s+/g, " ");
}
const card = (page, post) => page.locator("article.feed-post").filter({ hasText: post.caption });

async function feedAs(h, phone, userId) {
  const res = await phone.page.request.get(`${h.origin}/api/social/feed?filter=for_you`, { headers: { "x-smc-account": userId } });
  const body = await res.json().catch(() => null);
  return { status: res.status(), body, captions: (body?.items ?? []).map((p) => p.caption).sort() };
}

const notice = (page) => page.getByRole("alert").allInnerTexts().then((t) => t.join(" ").replace(/\s+/g, " ").trim() || null);

export async function humanA8(h) {
  const { page } = h.phones.human;
  const H = h.accounts.H;
  const G = h.accounts.G;
  let creator = null;
  await h.step(step("A8-H1", "human", "Join without a text check", "Community → birth date, handle, display name → Join JADOS Community, with no model behind the text check",
    "Refused in plain words; no public profile is made"), async () => {
    await page.goto(`${h.origin}/community`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator("#social-dob").fill("1990-05-05", { timeout: 30_000 });
    await page.locator("#social-handle").fill("a8_viewer");
    await page.locator("#social-display-name").fill("A8 Viewer");
    const before = await h.shot(page, "a8-h1-before");
    await page.getByRole("button", { name: "Join JADOS Community", exact: true }).click();
    await sleep(5_000);
    const said = await notice(page);
    const saved = community(h, H.id);
    return { actual: `page says "${said}"; public profiles ${saved.member}`, pass: Boolean(said) && saved.member === 0,
      persisted: saved, before, after: await h.shot(page, "a8-h1-after") };
  });

  creator = await createCreator(h);
  seedMember(h, H.id, "a8_viewer", "A8 Viewer");
  seedMember(h, G.id, "a8_other", "A8 Other");
  const author = seedMember(h, creator.id, "a8_creator", "A8 Creator");
  for (const post of CREATOR_POSTS) seedPost(h, author, post);
  seedFoods(h, H.id);

  await h.step(step("A8-H2", "human", "Read a creator's meal", "Open Community; read the feed the phone receives", "The meal, its foods and grams show; nothing private about the creator does"), async () => {
    const text = await openFeed(page, h.origin);
    const feed = await feedAs(h, h.phones.human, H.id);
    const leaks = [...privateLeaks(feed.body, { email: creator.email, userId: creator.id }), ...(text.includes(creator.email) ? ["email on the page"] : [])];
    const shown = CREATOR_POSTS.every((p) => text.includes(p.caption) && text.includes(p.title));
    return { actual: `feed ${feed.status}; both meals shown ${shown}; private fields ${leaks.length ? leaks.join(", ") : "none"}`,
      pass: feed.status === 200 && shown && text.includes("Banana (120g)") && leaks.length === 0, after: await h.shot(page, "a8-h2-after") };
  });
  await h.step(step("A8-H4", "human", "Save the meal", `Save recipe on "${CREATOR_POSTS[0].title}"`, "One recipe of mine with both foods; the creator's post is unchanged"), async () => {
    await card(page, CREATOR_POSTS[0]).getByRole("button", { name: /^Save recipe/ }).click();
    await sleep(4_000);
    const saved = community(h, H.id);
    const pressed = await card(page, CREATOR_POSTS[0]).getByRole("button", { name: /^Save recipe/ }).getAttribute("aria-pressed");
    return { actual: `button pressed ${pressed}; my recipes ${JSON.stringify(saved.saved)}; page says ${JSON.stringify(await notice(page))}`,
      pass: pressed === "true" && saved.saved.length === 1 && saved.saved[0].items === 2, persisted: saved, after: await h.shot(page, "a8-h4-after") };
  });
  await h.step(step("A8-H5", "human", "Save after my rules change", `${AVOIDED} goes on Avoid while the post is on screen → Save recipe on "${CREATOR_POSTS[1].title}"`,
    "Refused with the food named; nothing is saved; the button goes back"), async () => {
    sql(h.stack, `insert into food_membership_revisions (user_id, name_norm, status, rev) values (${uid(H.id)}, '${AVOIDED}', 'avoid', 1)
      on conflict (user_id, name_norm) do update set status = 'avoid', rev = food_membership_revisions.rev + 1`);
    await card(page, CREATOR_POSTS[1]).getByRole("button", { name: /^Save recipe/ }).click();
    await sleep(4_000);
    const said = await notice(page);
    const saved = community(h, H.id);
    const pressed = await card(page, CREATOR_POSTS[1]).getByRole("button", { name: /^Save recipe/ }).getAttribute("aria-pressed");
    return { actual: `page says "${said}"; button pressed ${pressed}; my recipes ${saved.saved.length}`,
      pass: /blueberries/i.test(said ?? "") && pressed === "false" && saved.saved.length === 1, persisted: saved, after: await h.shot(page, "a8-h5-after") };
  });
  await h.step(step("A8-H3", "human", "Adapt the meal to my rules", `The refusal's own "Adapt for me" → take the first replacement for ${AVOIDED} → Save adapted recipe`,
    "The avoided food is named and replaced by an admitted one; one new recipe names the creator; the creator's post is unchanged"), async () => {
    await page.getByRole("alert").getByRole("button", { name: "Adapt for me", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Adapt for me" });
    const list = sheet.getByRole("region", { name: "Ingredients" });
    await list.waitFor({ timeout: 30_000 });
    const before = await h.shot(page, "a8-h3-before");
    const post = () => sqlJson(h.stack, `select recipe_payload from social.posts where caption = '${CREATOR_POSTS[1].caption}'`);
    const was = JSON.stringify(post());
    const choices = list.getByRole("group", { name: /^Replacements for /i }).getByRole("button");
    if (!await choices.count()) return { actual: `no replacement offered: ${(await list.innerText()).replace(/\s+/g, " ")}`, pass: false, before };
    const taken = (await choices.first().innerText()).trim();
    await choices.first().click();
    await sheet.getByRole("button", { name: "Save adapted recipe", exact: true }).click();
    await sheet.getByRole("button", { name: "Done", exact: true }).waitFor({ timeout: 30_000 });
    const after = await h.shot(page, "a8-h3-after");
    await sheet.getByRole("button", { name: "Done", exact: true }).click();
    const saved = community(h, H.id).saved;
    const adapted = saved.find((r) => /Adapted from @a8_creator/.test(r.name));
    const kept = JSON.stringify(post()) === was;
    return { actual: `${AVOIDED} → ${taken}; my recipes ${JSON.stringify(saved)}; creator's post unchanged ${kept}`,
      pass: !new RegExp(AVOIDED, "i").test(taken) && saved.length === 2 && adapted?.items === 2 && kept, persisted: { saved }, before, after };
  });
  await h.step(step("A8-H6", "human", "Join a club", `Profile → Circles → ${CLUB} → Join → reload`, "The club reads Joined, also after a reload"), async () => {
    const row = () => page.getByRole("heading", { name: "Circles", exact: true }).locator("xpath=..")
      .getByText(CLUB, { exact: true }).locator("xpath=ancestor::div[2]").getByRole("button");
    const openProfile = async () => { await page.getByRole("button", { name: "Profile & Flex Chips", exact: true }).click(); await row().waitFor({ timeout: 15_000 }); };
    await openFeed(page, h.origin);
    await openProfile();
    await row().click();
    await sleep(2_500);
    const now = await row().innerText();
    await openFeed(page, h.origin);
    await openProfile();
    const later = await row().innerText();
    const saved = community(h, H.id);
    return { actual: `club reads "${now}", after reload "${later}"; clubs ${saved.clubs.join()}`,
      pass: now === "Joined" && later === "Joined" && saved.clubs.join() === "high-protein-recipes", persisted: saved, after: await h.shot(page, "a8-h6-after") };
  });
  await h.step(step("A8-H7", "human", "Block the creator", "Report or block @a8_creator → Block → reload", "Both posts go at once and stay gone; another member still sees them"), async () => {
    await openFeed(page, h.origin);
    const one = card(page, CREATOR_POSTS[0]);
    await one.getByRole("button", { name: "Report or block @a8_creator" }).click();
    await one.getByRole("button", { name: "Block", exact: true }).click();
    await sleep(3_000);
    const now = await page.locator("article.feed-post").filter({ hasText: "@a8_creator" }).count();
    const text = await openFeed(page, h.origin);
    const later = CREATOR_POSTS.filter((p) => text.includes(p.caption)).length;
    const other = (await feedAs(h, h.phones.agent, G.id)).captions.filter((c) => CREATOR_POSTS.some((p) => p.caption === c)).length;
    const saved = community(h, H.id);
    return { actual: `their posts on screen ${now}, after reload ${later}; another member sees ${other}; my saved recipe stays ${saved.saved.some((r) => r.name === "A8 banana bowl")}`,
      pass: now === 0 && later === 0 && other === 2 && saved.blocks === 1, persisted: saved, after: await h.shot(page, "a8-h7-after") };
  });
  await h.step(step("A8-H8", "human", "Take back my own post", "Withdraw post on my own post → confirm", "The post leaves my feed and every other member's feed"), async () => {
    seedPost(h, sql(h.stack, `select public_profile_id from social.profiles where user_id = ${uid(H.id)}`), OWN_POST);
    await openFeed(page, h.origin);
    const before = (await feedAs(h, h.phones.agent, G.id)).captions.includes(OWN_POST.caption);
    const mine = card(page, OWN_POST);
    const withdraw = mine.getByRole("button", { name: /withdraw/i });
    if (!(await withdraw.count())) {
      h.gapNote("community: a member cannot withdraw a published post");
      return { actual: `my post is shown ${await mine.count() === 1}; another member sees it ${before}; no withdraw control`, gap: true, after: await h.shot(page, "a8-h8-after") };
    }
    await withdraw.first().click();
    await sleep(600);
    await mine.getByRole("button", { name: /^(yes|withdraw)/i }).last().click();
    await sleep(3_000);
    const left = await card(page, OWN_POST).count();
    const other = (await feedAs(h, h.phones.agent, G.id)).captions.includes(OWN_POST.caption);
    const saved = community(h, H.id);
    return { actual: `on my screen ${left}; another member saw it ${before}, sees it now ${other}; saved state ${saved.own_posts.join()}`,
      pass: before && left === 0 && !other && saved.own_posts.join() === "removed", persisted: saved, after: await h.shot(page, "a8-h8-after") };
  });
}

export async function agentA8(h) {
  const { page } = h.phones.agent;
  const G = h.accounts.G;
  const token = await mintToken(page, h.origin, G.id, "a8-agent", ["read"]);
  h.tokens.G8 = token;
  const mcp = new McpClient(h.origin, token.raw);
  await h.step(step("A8-G1", "agent", "Do the same through Dash's tools", "tools/list", "The agent can read the feed, save and adapt a meal, join, block and withdraw"), async () => {
    const before = community(h, G.id);
    const missing = missingIntents((await mcp.tools()).names, COMMUNITY_INTENTS);
    for (const intent of missing) h.gapNote(`agent: no tool to ${intent}`);
    return { actual: missing.length ? `no tool to: ${missing.join("; ")}` : "all present", gap: missing.length > 0, pass: missing.length === 0, persisted: before };
  });
}
