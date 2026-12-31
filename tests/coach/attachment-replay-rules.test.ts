/** A stored attachment card is read back with the verdict of today; under other food rules it claims nothing. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { makeFakeDb, savedAssistant, type Row } from "./_w4c1_db";
import { seqIds } from "./_w4c1_helpers";
import { barcodeDraftSchema } from "@/lib/coach/ui-blocks";
import { withCurrentVerdicts } from "@/lib/server/stale-drafts";

vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
const evidence = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => { if (!evidence.client) throw new Error("no evidence"); return evidence.client; } }));
const { requireUser } = await import("@/lib/server/auth");
const { GET } = await import("@/app/api/coach/threads/[id]/route");

const id = (n: number) => `3f1b1a2c-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [A, B, REF, MESSAGE, THREAD] = [id(1), id(2), id(3), id(4), id(5)];
const clocks = (a: number, evidenceRev = 1): Record<string, Row[]> => ({
  account_rules_clock: [{ user_id: A, rules_rev: a }, { user_id: B, rules_rev: 7 }], evidence_clock: [{ id: 1, evidence_rev: evidenceRev }] });
const catalog = (user: string): Record<string, Row[]> => ({
  catalog_food_revisions: [{ id: 71, catalog_food_id: 7, description: "Plain rice", brand: null, category: "Grains",
    policy_categories: [], quality_class: "analytical", quality_flags: [], catalog_versions: { version_label: "v1" },
    catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [{ seq: 1, allergen_tags: [], raw_text: "rice" }] }],
  catalog_barcodes: [{ gtin14: "00012345678905", catalog_food_id: 7, source: "fdc_branded" }],
  food_refs: [{ id: REF, catalog_food_id: 7 }],
  constraint_profiles: [{ user_id: user, avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [] }],
});
const turn = { threadId: null, messageId: MESSAGE, text: "", now: "2026-09-19T16:00:00.000Z", tz: "UTC",
  attachment: { kind: "barcode" as const, v: 1 as const, gtin14: "00012345678905", foodRefId: REF, revisionId: "71",
    localDate: "2026-09-19", scannedAt: "2026-09-19T16:00:00.000Z" } };
type Messages = { blocks?: { draft: { match: { policy: { verdict: string } } } }[] }[];
const verdict = (messages: unknown) => (messages as Messages).flatMap((m) => m.blocks ?? [])[0]?.draft.match.policy.verdict;

/** Writes one scanned card for `user` and returns how the thread reads it back under each rules clock. */
async function scanned(user: string) {
  const db = makeFakeDb({ tables: { ...catalog(user), ...clocks(3) } });
  const sent = await runTurn(db.client, db.client, user, turn, { now: () => 0, newId: seqIds([THREAD, "block-1", "assistant-1"]) });
  expect(verdict(sent.messages)).toBe("allowed");
  const row = { ...savedAssistant(db.writes)!, thread_id: THREAD, created_at: "2026-09-19T16:00:00.000Z" } as Row;
  const read = async (rows: Record<string, Row[]>, toolCalls: unknown = row.tool_calls) => {
    vi.mocked(requireUser).mockResolvedValue({ userId: user, client: makeFakeDb({ tables: {
      coach_threads: [{ id: THREAD, user_id: user, title: "Chat", kind: "chat", last_message_at: null, deleted_at: null }],
      coach_messages: [{ ...row, tool_calls: toolCalls }], ...rows,
    } }).client });
    const res = await GET(new Request(`https://app.test/api/coach/threads/${THREAD}`), { params: Promise.resolve({ id: THREAD }) });
    return verdict((await res.json()).messages);
  };
  return { row, read };
}

describe("a reopened attachment card after the food rules changed", () => {
  beforeEach(() => { resetRateLimits(); vi.stubEnv("COACH_ENABLED", "1"); });
  afterEach(() => vi.unstubAllEnvs());

  it("shows not verified on the account whose rules changed, and leaves the other account's card", async () => {
    const [a, b] = [await scanned(A), await scanned(B)];
    expect(await a.read(clocks(3))).toBe("allowed");
    expect(await a.read(clocks(4))).toBe("unverified");
    expect(await b.read(clocks(4))).toBe("allowed");
  });

  it("claims nothing for a card with no stamp", async () => {
    const a = await scanned(A);
    const { rulesRev: _stamp, ...unstamped } = a.row.tool_calls as Record<string, unknown>;
    expect(await a.read(clocks(3), unstamped)).toBe("unverified");
  });

  it("judges a re-sent message the same way", async () => {
    const a = await scanned(A);
    const user = { id: MESSAGE, user_id: A, thread_id: THREAD, role: "user", content: "Scanned a barcode", seq: 1, tool_calls: {} };
    const db = makeFakeDb({ tables: { ...clocks(4), coach_messages: [user, { ...a.row, seq: 2 }],
      coach_threads: [{ id: THREAD, user_id: A, kind: "chat", deleted_at: null }] } });
    const replay = await runTurn(db.client, db.client, A, turn, { now: () => 0, newId: seqIds([]) });
    expect(verdict(replay.messages)).toBe("unverified");
  });
});

describe("a reopened card after the shared food evidence or the app changed", () => {
  type Food = { policy?: { verdict: string; reason?: string } };
  type Card = { policy: { blocked: boolean; reason?: string }; draft: { match: Food; items: (Food & { alternatives: Food[] })[] } };
  const [ALT, OTHER] = [id(6), id(7)];
  /** The catalog as it is today: `peanut` names the foods whose list now has peanuts. */
  const today = (peanut: string[], over: Record<string, Row[]> = {}): Record<string, Row[]> => {
    const foods = [[REF, 7], [ALT, 8]] as const;
    return { ...clocks(3, 2), constraint_profiles: [{ user_id: A, avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [] }],
      food_refs: foods.map(([ref, food]) => ({ id: ref, kind: "catalog", catalog_food_id: food })),
      catalog_food_revisions: foods.map(([ref, food]) => ({ id: food * 10 + 5, catalog_food_id: food, is_active: true, description: "Rice snack", brand: "Acme",
        category: "Snacks", policy_categories: [], catalog_portions: [], catalog_foods: { source: "fdc_branded" },
        catalog_ingredients: [{ seq: 1, name: "rice", allergen_tags: [], raw_text: peanut.includes(ref) ? "Rice, peanuts, salt." : "Rice, sugar, salt." }] })), ...over };
  };
  const allowed = { policy: { verdict: "allowed" } };
  const item = (seq: number, foodRefId: string | null, over: Row = {}) => ({ seq, label: "Rice snack", foodRefId, alternatives: [], ...allowed, ...over });
  const block = (draft: Row, over: Row = {}) => ({ kind: "log_draft", status: "pending", policy: { blocked: false }, draft, ...over });
  const scan = (policy: Row = { verdict: "allowed" }) => block({ match: { foodRefId: REF, revisionId: 70, policy } });
  const FACTS = { evidenceVersion: 1, build: null };
  const reopen = async (card: Row, tables: Record<string, Row[]>, facts: unknown = FACTS) => {
    const db = makeFakeDb({ tables });
    evidence.client = db.client;
    const [row] = await withCurrentVerdicts(db.client, A, [{ tool_calls: { rulesRev: 3, facts, blocks: [card] } }]);
    return { card: (row.tool_calls as unknown as { blocks: Card[] }).blocks[0], queries: db.queries };
  };
  afterEach(() => { evidence.client = null; vi.unstubAllEnvs(); });

  it("judges a scanned food again and stops the card when it is now blocked", async () => {
    expect((await reopen(scan(), today([]))).card).toMatchObject({ policy: { blocked: false }, draft: { match: allowed } });
    expect((await reopen(scan(), today([REF]))).card).toMatchObject({
      policy: { blocked: true, reason: "allergen:peanut", blockedItemIds: [REF] }, draft: { match: { policy: { verdict: "blocked", reason: "allergen:peanut" } } } });
    expect((await reopen(scan({ verdict: "unverified" }), today([REF]))).card.draft.match.policy?.verdict).toBe("blocked");
  });

  it("shows what a new rule blocks, and calls nothing else allowed under it", async () => {
    expect((await reopen(scan(), { ...today([REF]), ...clocks(4) })).card).toMatchObject({ policy: { blocked: true }, draft: { match: { policy: { verdict: "blocked" } } } });
    expect((await reopen(scan(), { ...today([]), ...clocks(4) })).card).toMatchObject({ policy: { blocked: false }, draft: { match: { policy: { verdict: "unverified" } } } });
  });

  it("judges each food of a photo and its other matches", async () => {
    const other = (foodRefId: string) => ({ foodRefId, label: "Rice snack", ...allowed });
    const { card } = await reopen(block({ items: [item(0, REF, { alternatives: [other(ALT)] }), item(1, ALT, { alternatives: [other(REF)] })] }), today([ALT]));
    expect(card.draft.items.map((i) => [i.policy?.verdict, i.alternatives[0].policy?.verdict])).toEqual([["allowed", "blocked"], ["blocked", "allowed"]]);
  });

  it("lets a label answer for itself, and its match only add a block", async () => {
    const label = (text: string) => block({ labelFood: { name: "Rice snack", per100g: {}, ingredientsText: text, allergenTags: [] }, items: [item(0, REF)] });
    const said = async (text: string, peanut: string[]) => (await reopen(label(text), today(peanut))).card.draft.items[0].policy?.verdict;
    expect([await said("Rice, sugar, salt.", []), await said("Rice, sugar, salt.", [REF]), await said("Rice, peanuts, salt.", [])]).toEqual(["allowed", "blocked", "blocked"]);
  });

  it("counts the check the person made of the matched product for its label too", async () => {
    const noList = block({ labelFood: { name: "Rice snack", per100g: {}, allergenTags: [] }, items: [item(0, REF)] });
    const checks = { user_allergen_checks: [{ user_id: A, food_key: "catalog_revision:75", allergen: "peanut" }] };
    const said = async (over: Record<string, Row[]>) => (await reopen(noList, today([], over))).card.draft.items[0].policy?.verdict;
    expect([await said({}), await said(checks)]).toEqual(["unverified", "allowed"]);
  });

  it("opens the chat when one of its cards cannot be read", async () => {
    const odd = block({ labelFood: { name: "Rice snack" }, items: [item(0, REF)] });
    expect((await reopen(odd, today([]))).card.draft.items[0].policy?.verdict).toBe("unverified");
  });

  it("leaves out the details of a rule that is too long for a card, so the card stays on screen", async () => {
    const long = "peanut".repeat(30), tables = today([]);
    tables.constraint_profiles[0].avoid_allergens = [long];
    (tables.catalog_food_revisions[0].catalog_ingredients as Row[])[0].allergen_tags = [long];
    const { policy, draft } = (await reopen(scan(), tables)).card;
    expect([policy.blocked, policy.reason, draft.match.policy?.verdict]).toEqual([true, undefined, "blocked"]);
    expect(barcodeDraftSchema.shape.match.shape.policy.safeParse(draft.match.policy).success).toBe(true);
  });

  it("only warns when a diet choice from the setup is what blocks the scan", async () => {
    const rules = { constraint_profiles: [], user_settings: [{ user_id: A, diet_prefs: { flags: ["no_peanuts"] } }] };
    expect((await reopen(scan(), today([REF], rules))).card).toMatchObject({ policy: { blocked: false }, draft: { match: { policy: { verdict: "blocked" } } } });
  });

  it("says not verified when a food cannot be checked now, and never takes a block away", async () => {
    expect((await reopen(block({ items: [item(0, OTHER)] }), today([]))).card.draft.items[0].policy?.verdict).toBe("unverified");
    const db = makeFakeDb({ tables: today([]), readErrors: { food_allergen_evidence: { message: "down" } } });
    evidence.client = db.client;
    const [row] = await withCurrentVerdicts(db.client, A, [{ tool_calls: { rulesRev: 3, facts: FACTS, blocks: [scan()] } }]);
    expect((row.tool_calls as unknown as { blocks: Card[] }).blocks[0].draft.match.policy?.verdict).toBe("unverified");
    expect((await reopen(scan({ verdict: "blocked", reason: "allergen:egg" }), today([]))).card.draft.match.policy).toEqual({ verdict: "blocked", reason: "allergen:egg" });
  });

  it("checks again after a new build, and reads no food while nothing changed", async () => {
    const same = { ...today([REF]), ...clocks(3, 1) };
    const still = await reopen(scan(), same);
    expect(still.card.draft.match.policy?.verdict).toBe("allowed");
    expect(still.queries).toEqual([]);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "build-b");
    expect((await reopen(scan(), same)).card.draft.match.policy?.verdict).toBe("blocked");
  });
});
