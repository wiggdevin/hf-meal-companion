// Live T9/C11 rehearsal check against ai-first-rehearsal branch (refuses production).
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { CoachAction } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachTurnResponse } from "@/lib/coach/types";
import { PRODUCTION_REF, runReactServerChild } from "./_root-a-cli";

const [TZ, EMAIL, PASSWORD] = ["America/Denver", "t9-live-check@meal-companion.test", "t9-live-check-rehearsal-only"];
const PROOF_PATH = join(homedir(), ".claude/goal-state/sasha-ai-first/proof/C11-turns.json");
const [ADMIN_KEY_ENV, FORBIDDEN, CHILD] = [["SUPABASE", "SERVICE", "ROLE", "KEY"].join("_"),
  /apple|gluten|dairy|pouch|honey|syrup|sugar/i, "--coach-live-react-server-child"];
type Macros = { kcal: number; protein: number; carbs: number; fat: number };
type TurnProof = { sentence: string; path: string; elapsedMs: number; actions: string[]; cards: number; passed: boolean;
  assertions: { name: string; passed: boolean; detail?: string }[]; response?: CoachTurnResponse; error?: string };
const SENTENCES = ["I woke up late, can you move all my meals by 30 minutes?", "make me 5 suggestions from my eats list",
  "suggest a snack that fits my remaining macros", "add watermelon to my avoid list"] as const;
const FOODS: readonly [string, string, "protein" | "carb" | "fat", number, number, number, number][] = [
  ["chicken", "Chicken breast, roasted", "protein", 165, 31, 0, 3.6], ["turkey", "Turkey breast, roasted", "protein", 135, 30, 0, 1],
  ["tuna", "Tuna, light, canned in water", "protein", 116, 25.5, 0, 0.8], ["salmon", "Salmon, cooked", "protein", 206, 22, 0, 12],
  ["shrimp", "Shrimp, cooked", "protein", 99, 24, 0.2, 0.3], ["beef", "Beef sirloin, grilled", "protein", 217, 27, 0, 12],
  ["egg-whites", "Egg whites, cooked", "protein", 52, 10.9, 0.7, 0.2], ["pork", "Pork tenderloin, roasted", "protein", 143, 26, 0, 3.5],
  ["rice", "Rice, white, cooked", "carb", 130, 2.7, 28, 0.3], ["sweet-potato", "Sweet potato, baked", "carb", 90, 2, 20.7, 0.2],
  ["banana", "Banana, raw", "carb", 89, 1.1, 22.8, 0.3], ["tortilla", "Corn tortilla", "carb", 218, 5.7, 44.6, 2.9],
  ["avocado", "Avocado, raw", "fat", 160, 2, 8.5, 14.7], ["olive-oil", "Olive oil", "fat", 884, 0, 0, 100],
];
const per100 = (energy_kcal: number, protein: number, carbohydrate: number, fat_total: number) =>
  ({ energy_kcal, protein, carbohydrate, fat_total });
const must = (label: string, error: { message: string } | null) => { if (error) throw new Error(`${label}: ${error.message}`); };

function loadProviderKeys(): void {
  let src = "";
  try { src = readFileSync(".env.local", "utf8"); } catch { return; }
  for (const raw of src.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?(GEMINI_API_KEY|TYPESAFE_API_KEY)\s*=\s*(.*)\s*$/.exec(raw);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}

function configureEnvironment(): void {
  loadProviderKeys();
  const { SUPABASE_TEST_URL: url = "", SUPABASE_TEST_ANON_KEY: anon = "",
    SUPABASE_TEST_SERVICE_ROLE_KEY: adminKey = "" } = process.env;
  if (!url || !anon || !adminKey || !process.env.SUPABASE_TEST_DB_URL) throw new Error("SUPABASE_TEST_* env is incomplete.");
  if (url.includes(PRODUCTION_REF)) throw new Error("Refusing the production Supabase project.");
  Object.assign(process.env, { SUPABASE_URL: url, [ADMIN_KEY_ENV]: adminKey, NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anon, COACH_ENABLED: "1",
    HEALTH_CONTEXT_PROVIDER: "gemini", GEMINI_BILLING_ATTESTED: "1" });
  if ((process.env.SUPABASE_URL ?? "").includes(PRODUCTION_REF)) throw new Error("SUPABASE_URL points at production.");
  if (!process.env.GEMINI_API_KEY || !process.env.TYPESAFE_API_KEY) throw new Error("GEMINI_API_KEY and TYPESAFE_API_KEY required.");
}

function safeError(error: unknown): string {
  let s = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  for (const v of [process.env.SUPABASE_TEST_URL, process.env.SUPABASE_TEST_ANON_KEY, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY,
    process.env.SUPABASE_TEST_DB_URL, process.env.GEMINI_API_KEY, process.env.TYPESAFE_API_KEY]) if (v) s = s.replaceAll(v, "[REDACTED]");
  return s.replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[REDACTED_DB_URL]")
    .replace(/https:\/\/[a-z0-9-]+\.supabase\.co/gi, "[REDACTED_SUPABASE_URL]");
}

async function ensureUser(db: SupabaseClient): Promise<string> {
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = data.users.find((u) => u.email === EMAIL);
    if (found) { must("updateUserById", (await db.auth.admin.updateUserById(found.id, { password: PASSWORD })).error); return found.id; }
    if (data.users.length < 200) break;
  }
  const { data, error } = await db.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("Could not create the T9 test user.");
  return data.user.id;
}

async function signedInClient(): Promise<SupabaseClient> {
  const [url, key] = [process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""];
  const auth = { persistSession: false, autoRefreshToken: false };
  const { data, error } = await createClient(url, key, { auth }).auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  if (error || !data.session) throw error ?? new Error("Could not sign in the T9 test user.");
  return createClient(url, key, { auth, global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
}

async function seedRehearsal(db: SupabaseClient, userId: string, date: string): Promise<void> {
  must("test_reset_user", (await db.rpc("test_reset_user", { p_user_id: userId })).error);
  const { seedCatalogFood } = await import("../tests/log/fixtures");
  for (const [slug, description, role, kcal, p, c, f] of FOODS) {
    const fx = await seedCatalogFood(db, userId, {
      sourceId: `t9-live-${slug}`, description, versionLabel: "t9-live-check-1", per100g: per100(kcal, p, c, f) });
    must("user_food_prefs", (await db.from("user_food_prefs").upsert({
      user_id: userId, food_ref_id: fx.foodRefId, status: "eats", role, rev: 1 })).error);
  }
  for (const s of ["a", "b"]) await seedCatalogFood(db, userId, {
    sourceId: `t9-live-watermelon-${s}`, description: "Watermelon, raw",
    versionLabel: "t9-live-check-1", per100g: per100(30, 0.6, 7.6, 0.2) });
  const now = new Date().toISOString();
  const rows: [string, Record<string, unknown>][] = [
    ["constraint_profiles", { user_id: userId, conditions: ["ulcerative colitis"], notes: null,
      avoid_allergens: ["gluten", "dairy", "apple"], avoid_food_ref_ids: [],
      banned_categories: ["simple_sugars", "pouches", "ultra_processed", "onion_garlic", "legumes"], rev: 1 }],
    ["user_settings", { user_id: userId, first_opened_at: "2026-08-01T00:00:00.000Z", slot_times: {}, shift_minutes: 0,
      protein_locked: true, height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: null, weight_kg: 60,
      activity_level: "moderate", goal: "recomp", training_weekdays: [1, 3, 4, 5],
      diet_prefs: { flags: ["gluten_free", "dairy_free"] }, onboarded_at: now, rev: 1 }],
    ["plan_days", { user_id: userId, local_date: date, floor_day: false, swaps: {}, slot_notes: {}, item_overrides: {}, rev: 1 }],
    ["days", { date, data: { date, eaten: { coffee: now, "meal-1": now }, updatedAt: now }, updated_at: now }],
  ];
  for (const [table, row] of rows) must(table, (await db.from(table).upsert(row)).error);
}

const writeProof = (payload: unknown) => {
  mkdirSync(join(PROOF_PATH, ".."), { recursive: true });
  writeFileSync(PROOF_PATH, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
};
const refsOf = (a: CoachAction) => ("foodRefId" in a ? [a.foodRefId, ...(("alsoFoodRefIds" in a && a.alsoFoodRefIds) || [])] : []);
const fits = (card: ComposedMeal, rem: Macros) => (Object.keys(rem) as (keyof Macros)[]).every((k) => card.totals[k] <= rem[k] + 0.001);

function assertionsFor(idx: number, r: CoachTurnResponse, ms: number, rem: Macros | null, targets: unknown,
  melonRefs: Set<string>): [string, boolean, string?][] {
  const cards = r.composed ?? [];
  if (idx === 0) {
    const a = r.actions[0];
    return [["fastPath === true", r.fastPath === true], ["exactly one action", r.actions.length === 1, `got ${r.actions.length}`],
      ["shift_schedule +30 remaining", a?.kind === "shift_schedule" && a.minutes === 30 && a.scope === "remaining",
        JSON.stringify(a ?? null)], ["non-empty reply", (r.messages.at(-1)?.content.trim().length ?? 0) > 0],
      ["elapsed < 2000 ms", ms < 2_000, `got ${ms} ms`]];
  }
  if (idx === 1) {
    const anchors = cards.map((c) => c.anchorProtein?.trim().toLowerCase() ?? "");
    const bad = cards.flatMap((c) => c.items.map((i) => i.name)).filter((n) => FORBIDDEN.test(n));
    return [["exactly five composed cards", cards.length === 5, `got ${cards.length}`],
      ["five distinct protein anchors", anchors.length === 5 && anchors.every(Boolean) && new Set(anchors).size === 5,
        JSON.stringify(anchors)], ["every item policy allowed", cards.every((c) => c.items.every((i) => i.verdict === "allowed"))],
      ["no forbidden item names", !bad.length, JSON.stringify(bad)]];
  }
  if (idx === 2) return [["at least one composed card", cards.length >= 1, `got ${cards.length}`],
    ["every card <= 300 kcal", cards.every((c) => c.totals.kcal <= 300), JSON.stringify(cards.map((c) => c.totals.kcal))],
    rem ? ["every card within today's remaining macros", cards.every((c) => fits(c, rem)),
      JSON.stringify({ remaining: rem, totals: cards.map((c) => c.totals) })]
      : ["no target revision, so no remaining-macro bound", targets === null, JSON.stringify({ targets })]];
  const a = r.actions.find((c) => c.kind === "add_to_avoid");
  const actual = new Set(a ? refsOf(a) : []);
  return [["add_to_avoid action", a !== undefined, JSON.stringify(r.actions)],
    ["all same-name refs grounded", melonRefs.size === actual.size && [...melonRefs].every((id) => actual.has(id)),
      JSON.stringify({ expected: [...melonRefs], actual: [...actual] })]];
}

async function main(): Promise<void> {
  configureEnvironment();
  const [{ adminClient }, { runTurn }, { buildDayContext }, { localDateIn }, { sameNameRefIds }] = await Promise.all([
    import("@/lib/server/admin"), import("@/lib/server/coach-turn"), import("@/lib/server/day-context"),
    import("@/lib/server/jobs"), import("@/lib/server/catalog-names")]);
  const db = adminClient();
  const [userId, client, date] = [await ensureUser(db), await signedInClient(), localDateIn(TZ, new Date())];
  await seedRehearsal(db, userId, date);
  const day = await buildDayContext(db, userId, date, TZ);
  if (day.slots.filter((s) => s.state === "eaten").length !== 2) throw new Error("Expected two eaten plan slots.");
  const melonRefs = new Set(await sameNameRefIds(client, db, userId, "Watermelon, raw"));
  if (melonRefs.size < 2) throw new Error("Expected at least two same-name watermelon refs.");
  const proofs: TurnProof[] = [];
  let threadId: string | null = null;
  for (const [idx, sentence] of SENTENCES.entries()) {
    const started = Date.now();
    try {
      const response = await runTurn(client, db, userId, {
        threadId, messageId: randomUUID(), text: sentence, now: new Date().toISOString(), tz: TZ });
      const elapsedMs = Date.now() - started;
      threadId = response.threadId;
      const path = response.fastPath ? "fast-path (Jev)"
        : response.model.modelId ? `LLM (${response.model.provider}/${response.model.modelId})` : "non-generative";
      const assertions = assertionsFor(idx, response, elapsedMs, day.remaining, day.targets, melonRefs)
        .map(([name, passed, detail]) => ({ name, passed, ...(passed || !detail ? {} : { detail }) }));
      proofs.push({ sentence, path, elapsedMs, actions: response.actions.map((a) => a.kind),
        cards: response.composed?.length ?? 0, passed: assertions.every((a) => a.passed), assertions, response });
    } catch (error) {
      proofs.push({ sentence, path: "error", elapsedMs: Date.now() - started, actions: [], cards: 0,
        passed: false, assertions: [], error: safeError(error) });
      break;
    }
  }
  const passed = proofs.length === SENTENCES.length && proofs.every((p) => p.passed);
  writeProof({ generatedAt: new Date().toISOString(), branch: "ai-first-rehearsal", date, timezone: TZ,
    remainingBeforeTurns: day.remaining, turns: proofs, passed });
  console.table(proofs.map((p) => ({ sentence: p.sentence, path: p.path, "elapsed ms": p.elapsedMs,
    actions: p.actions.join(", ") || "none", cards: p.cards, result: p.passed ? "PASS" : "FAIL" })));
  for (const p of proofs.filter((item) => !item.passed)) {
    console.error(`FAIL: ${p.sentence}`);
    for (const a of p.assertions.filter((x) => !x.passed)) console.error(`  ${a.name}: ${a.detail ?? "failed"}`);
    if (p.error) console.error(`  ${p.error}`);
    if (p.response) console.error(JSON.stringify(p.response, null, 2));
  }
  console.log(`proof: ${PROOF_PATH}`);
  process.exitCode = passed ? 0 : 1;
}

if (!process.argv.includes(CHILD)) loadProviderKeys();
if (!runReactServerChild(import.meta.url, CHILD, [], safeError)) {
  void main().catch((error: unknown) => {
    const detail = safeError(error);
    writeProof({ generatedAt: new Date().toISOString(), passed: false, setupError: detail });
    console.error(`${detail}\nproof: ${PROOF_PATH}`);
    process.exitCode = 1;
  });
}
