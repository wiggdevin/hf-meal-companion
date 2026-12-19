/** Journey A8: join refusal, feed privacy, save/avoid/adapt recipe, club join, block, withdraw. */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { checkMissingTools, McpClient, mintToken } from "./jados-journey.agent.mjs";
import { sql, sqlUuid } from "./jados-journey.stack.mjs";
import { btn, collapse, flat, goto, role } from "./jados-journey.ui.mjs";

const CLUB = "High-Protein Recipes";
export const PRIVATE = { birthDate: "1990-03-17", reviewNote: "a8-private-marker" }, AVOIDED = "blueberries";
export const CREATOR_POSTS = [
  { caption: "A8 fruit before work", title: "A8 banana bowl",
    ingredients: [{ name: "Strawberries", grams: 150 }, { name: "Banana", grams: 120 }] },
  { caption: "A8 berries after a run", title: "A8 blueberry bowl",
    ingredients: [{ name: "Strawberries", grams: 150 }, { name: "Blueberries", grams: 100 }] }, ];
export const OWN_POST = { caption: "A8 my own post", title: "A8 own rice", ingredients: [{ name: "White rice, cooked", grams: 150 }] };
export const COMMUNITY_INTENTS = {
  "read the community feed": ["get_community_feed", "list_community_posts"],
  "save a community recipe": ["save_community_recipe", "save_post_recipe"],
  "adapt a recipe to my rules": ["adapt_recipe"], "join a club": ["join_circle", "join_club"],
  "block a member": ["block_member"], "withdraw my post": ["withdraw_post", "retract_post"], };
export const VIEWER_FOODS = [
  { name: "Strawberries", role: "carb", per100g: { protein: 0.7, carbohydrate: 7.7, fat_total: 0.3, energy_kcal: 32 } },
  { name: "Banana", role: "carb", per100g: { protein: 1.1, carbohydrate: 22.8, fat_total: 0.3, energy_kcal: 89 } },
  { name: "Blueberries", role: "carb", per100g: { protein: 0.7, carbohydrate: 14.5, fat_total: 0.3, energy_kcal: 57 } }, ];
export function privateLeaks(payload, { email, userId }) {
  const text = JSON.stringify(payload ?? null);
  const keys = ["user_id", "userId", "email", "birth", "weight_lb", "weightLb", "adult_verified"];
  return [...keys.filter((k) => new RegExp(`"[^"]*${k}[^"]*":`).test(text)).map((k) => `key ${k}`),
    ...(email && text.includes(email) ? ["email"] : []), ...(userId && text.includes(userId) ? ["account id"] : []),
    ...Object.entries(PRIVATE).filter(([, v]) => text.includes(v)).map(([k]) => k)]; }
const seedMember = (h, id, handle, name) => {
  const profile = randomUUID(), u = sqlUuid(id);
  h.q(`insert into public.social_accounts (user_id, public_profile_id, adult_verified, adult_birth_date,
      adult_verified_at, tribe, social_opted_in) values (${u}, '${profile}', true, '${PRIVATE.birthDate}', now(), 'sweet', true)
    on conflict (user_id) do update set public_profile_id = excluded.public_profile_id, adult_verified = true,
      adult_birth_date = excluded.adult_birth_date, adult_verified_at = now(), tribe = 'sweet', social_opted_in = true;
    insert into social.profiles (public_profile_id, user_id, handle, display_name, tribe, is_adult, is_active)
    values ('${profile}', ${u}, '${handle}', '${name}', 'sweet', true, true)`);
  return profile; };
export const seedFoods = (h, id) => {
  const u = sqlUuid(id);
  for (const f of VIEWER_FOODS) sql(h.stack, `with f as (insert into public.user_foods (user_id, name, kind, per_100g)
      values (${u}, '${f.name}', 'custom', '${JSON.stringify(f.per100g)}'::jsonb) returning id),
    r as (insert into public.food_refs (kind, user_food_id) select 'user', id from f returning id)
    insert into public.user_food_prefs (user_id, food_ref_id, status, role) select ${u}, id, 'eats', '${f.role}' from r`); };
const seedPost = (h, profile, p) => h.q(`with p as (insert into social.posts (author_profile_id, kind, caption,
    tribe, tags, recipe_payload, status, spectrum_score) values (${sqlUuid(profile)}, 'recipe', '${p.caption}', 'sweet', '{}',
    '${JSON.stringify({ title: p.title, kcal: null, proteinG: null, carbsG: null, fatG: null,
      ingredients: p.ingredients, steps: [] })}'::jsonb, 'published', 90) returning id) select id from p`);
const community = (h, id) => {
  const u = sqlUuid(id);
  return h.qj(`select json_build_object(
    'member', (select count(*) from social.profiles where user_id = ${u}),
    'opted_in', (select coalesce(bool_or(social_opted_in), false) from public.social_accounts where user_id = ${u}),
    'clubs', (select coalesce(json_agg(c.slug order by c.slug), '[]') from social.circle_members m
      join social.circles c on c.id = m.circle_id join social.profiles p using (public_profile_id) where p.user_id = ${u}),
    'blocks', (select count(*) from social.blocks b join social.profiles p on p.public_profile_id = b.blocker_profile_id
      where p.user_id = ${u}),
    'saved', (select coalesce(json_agg(json_build_object('name', r.name, 'items', (select count(*) from recipe_items i
      join recipe_revisions v on v.id = i.recipe_revision_id where v.recipe_id = r.id)) order by r.name), '[]')
      from recipes r where r.user_id = ${u} and r.deleted_at is null and r.name like 'A8 %'),
    'own_posts', (select coalesce(json_agg(o.status order by o.status), '[]') from social.posts o
      join social.profiles p on p.public_profile_id = o.author_profile_id where p.user_id = ${u}))`); };
const openFeed = async (p, o) => {
  await goto(p, `${o}/community`); await p.getByRole("main").first().waitFor({ timeout: 30_000 });
  await p.locator("article.feed-post").first().waitFor({ timeout: 30_000 }).catch(() => {}); await sleep(1_500); return flat(p); };
const card = (p, post) => p.locator("article.feed-post").filter({ hasText: post.caption });
const notice = (p) => p.getByRole("alert").allInnerTexts().then((t) => collapse(t.join(" ")) || null);
const feedAs = async (h, ph, id) => {
  const res = await ph.page.request.get(`${h.origin}/api/social/feed?filter=for_you`, { headers: { "x-smc-account": id } });
  const body = await res.json().catch(() => null);
  return { status: res.status(), body, captions: (body?.items ?? []).map((p) => p.caption).sort() }; };
export async function humanA8(h) {
  const { page } = h.phones.human, H = h.accounts.H, G = h.accounts.G;
  await h.s("A8-H1", "Join without a text check", "Community → Join (no model)", "Refused; no profile", async () => {
    await goto(page, `${h.origin}/community`); await page.locator("#social-dob").fill("1990-05-05", { timeout: 30_000 });
    await page.locator("#social-handle").fill("a8_viewer"); await page.locator("#social-display-name").fill("A8 Viewer");
    const before = await h.shot(page, "a8-h1-before"); await btn(page, "Join JADOS Community").click(); await sleep(5_000);
    const said = await notice(page), saved = community(h, H.id);
    return { actual: `"${said}"; profiles=${saved.member}`, pass: Boolean(said) && saved.member === 0,
      persisted: saved, before, after: await h.shot(page, "a8-h1-after") }; });
  const email = h.accounts.H.email.replace("@", "-creator@");
  const cr = await fetch(`${h.stack.url}/auth/v1/admin/users`, { method: "POST",
    headers: { apikey: h.stack.serviceKey, Authorization: `Bearer ${h.stack.serviceKey}`, "content-type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true, user_metadata: { note: PRIVATE.reviewNote } }) });
  if (!cr.ok) throw new Error(`creator account ${cr.status}`);
  const creator = { email, id: h.userId(email) };
  seedMember(h, H.id, "a8_viewer", "A8 Viewer"); seedMember(h, G.id, "a8_other", "A8 Other");
  const author = seedMember(h, creator.id, "a8_creator", "A8 Creator");
  CREATOR_POSTS.forEach((p) => seedPost(h, author, p)); seedFoods(h, H.id);
  await h.s("A8-H2", "Read a creator's meal", "Open Community; read feed JSON", "Shows meal; no private leaks", async () => {
    const text = await openFeed(page, h.origin), feed = await feedAs(h, h.phones.human, H.id);
    const leaks = [...privateLeaks(feed.body, { email: creator.email, userId: creator.id }),
      ...(text.includes(creator.email) ? ["email on the page"] : [])];
    const shown = CREATOR_POSTS.every((p) => text.includes(p.caption) && text.includes(p.title));
    return { actual: `feed=${feed.status} shown=${shown} leaks=${leaks.join(",") || "none"}`,
      pass: feed.status === 200 && shown && text.includes("Banana (120g)") && !leaks.length, after: await h.shot(page, "a8-h2-after") };
  });
  await h.s("A8-H4", "Save the meal", `Save "${CREATOR_POSTS[0].title}"`, "1 recipe saved", async () => {
    const save = btn(card(page, CREATOR_POSTS[0]), /^Save recipe/); await save.click(); await sleep(4_000);
    const saved = community(h, H.id), pressed = await save.getAttribute("aria-pressed");
    return { actual: `pressed=${pressed} saved=${saved.saved.length}`,
      pass: pressed === "true" && saved.saved.length === 1 && saved.saved[0].items === 2,
      persisted: saved, after: await h.shot(page, "a8-h4-after") }; });
  await h.s("A8-H5", "Save after my rules change", `Avoid ${AVOIDED} → Save "${CREATOR_POSTS[1].title}"`, "Refused", async () => {
    h.q(`insert into food_membership_revisions (user_id, name_norm, status, rev) values (${sqlUuid(H.id)}, '${AVOIDED}',
      'avoid', 1) on conflict (user_id, name_norm) do update set status = 'avoid', rev = food_membership_revisions.rev + 1`);
    const save = btn(card(page, CREATOR_POSTS[1]), /^Save recipe/); await save.click(); await sleep(4_000);
    const said = await notice(page), saved = community(h, H.id), pressed = await save.getAttribute("aria-pressed");
    return { actual: `"${said}" pressed=${pressed} saved=${saved.saved.length}`,
      pass: /blueberries/i.test(said ?? "") && pressed === "false" && saved.saved.length === 1,
      persisted: saved, after: await h.shot(page, "a8-h5-after") }; });
  await h.s("A8-H3", "Adapt the meal to my rules", `Adapt for me → replace ${AVOIDED}`, "Saved; post unchanged", async () => {
    await btn(page.getByRole("alert"), "Adapt for me").click();
    const sheet = role(page, "dialog", "Adapt for me"), list = role(sheet, "region", "Ingredients");
    await list.waitFor({ timeout: 30_000 }); const before = await h.shot(page, "a8-h3-before");
    const post = () => h.qj(`select recipe_payload from social.posts where caption = '${CREATOR_POSTS[1].caption}'`);
    const was = JSON.stringify(post()), choices = role(list, "group", /^Replacements for /i).getByRole("button");
    if (!(await choices.count())) return { actual: `no replacement: ${collapse(await list.innerText())}`, pass: false, before };
    const taken = (await choices.first().innerText()).trim();
    await choices.first().click(); await btn(sheet, "Save adapted recipe").click();
    await btn(sheet, "Done").waitFor({ timeout: 30_000 }); const after = await h.shot(page, "a8-h3-after");
    await btn(sheet, "Done").click(); const saved = community(h, H.id).saved, kept = JSON.stringify(post()) === was;
    return { actual: `${AVOIDED}→${taken} saved=${saved.length} kept=${kept}`,
      pass: !new RegExp(AVOIDED, "i").test(taken) && saved.length === 2
        && saved.find((r) => /Adapted from @a8_creator/.test(r.name))?.items === 2 && kept, persisted: { saved }, before, after }; });
  await h.s("A8-H6", "Join a club", `Circles → ${CLUB} → Join → reload`, "Reads Joined", async () => {
    const row = () => role(page, "heading", "Circles").locator("xpath=..")
      .getByText(CLUB, { exact: true }).locator("xpath=ancestor::div[2]").getByRole("button");
    const open = async () => { await btn(page, "Profile & Flex Chips").click(); await row().waitFor({ timeout: 15_000 }); };
    await openFeed(page, h.origin); await open(); await row().click(); await sleep(2_500);
    const now = await row().innerText(); await openFeed(page, h.origin); await open();
    const later = await row().innerText(), saved = community(h, H.id);
    return { actual: `${now}/${later} clubs=${saved.clubs.join()}`,
      pass: now === "Joined" && later === "Joined" && saved.clubs.join() === "high-protein-recipes",
      persisted: saved, after: await h.shot(page, "a8-h6-after") }; });
  await h.s("A8-H7", "Block the creator", "Block @a8_creator → reload", "Gone for me; kept for other", async () => {
    await openFeed(page, h.origin); const one = card(page, CREATOR_POSTS[0]);
    await btn(one, "Report or block @a8_creator").click(); await btn(one, "Block").click(); await sleep(3_000);
    const now = await page.locator("article.feed-post").filter({ hasText: "@a8_creator" }).count();
    const text = await openFeed(page, h.origin), later = CREATOR_POSTS.filter((p) => text.includes(p.caption)).length;
    const other = (await feedAs(h, h.phones.agent, G.id)).captions.filter((c) => CREATOR_POSTS.some((p) => p.caption === c)).length;
    const saved = community(h, H.id);
    return { actual: `now=${now} reload=${later} other=${other}`,
      pass: now === 0 && later === 0 && other === 2 && saved.blocks === 1, persisted: saved, after: await h.shot(page, "a8-h7-after") };
  });
  await h.s("A8-H8", "Take back my own post", "Withdraw post → confirm", "Removed from all feeds", async () => {
    seedPost(h, h.q(`select public_profile_id from social.profiles where user_id = ${sqlUuid(H.id)}`), OWN_POST);
    await openFeed(page, h.origin); const before = (await feedAs(h, h.phones.agent, G.id)).captions.includes(OWN_POST.caption);
    const mine = card(page, OWN_POST), withdraw = btn(mine, /withdraw/i);
    if (!(await withdraw.count())) {
      h.gapNote("community: a member cannot withdraw a published post");
      return { actual: `shown=${await mine.count() === 1} other=${before} no withdraw`,
        gap: true, after: await h.shot(page, "a8-h8-after") }; }
    await withdraw.first().click(); await sleep(600); await btn(mine, /^(yes|withdraw)/i).last().click(); await sleep(3_000);
    const left = await card(page, OWN_POST).count(), saved = community(h, H.id);
    const other = (await feedAs(h, h.phones.agent, G.id)).captions.includes(OWN_POST.caption);
    return { actual: `mine=${left} other=${before}→${other} saved=${saved.own_posts.join()}`,
      pass: before && left === 0 && !other && saved.own_posts.join() === "removed",
      persisted: saved, after: await h.shot(page, "a8-h8-after") }; }); }
export async function agentA8(h) {
  const G = h.accounts.G; h.tokens.G8 = await mintToken(h.phones.agent.page, h.origin, G.id, "a8-agent", ["read"]);
  const mcp = new McpClient(h.origin, h.tokens.G8.raw);
  await h.s("A8-G1", "Do the same through Dash's tools", "tools/list", "Read, save, adapt, join, block, withdraw",
    async () => ({ ...(await checkMissingTools(h, mcp, COMMUNITY_INTENTS)), persisted: community(h, G.id) })); }
