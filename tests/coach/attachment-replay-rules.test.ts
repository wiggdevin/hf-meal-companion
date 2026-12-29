/** A stored attachment card keeps the verdict of the rules it was made under; under other rules it claims nothing. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimits } from "@/lib/server/ratelimit";
import { runTurn } from "@/tests/coach/fixtures/run-turn";
import { makeFakeDb, savedAssistant, type Row } from "./_w4c1_db";
import { seqIds } from "./_w4c1_helpers";

vi.mock("@/lib/server/auth", async (original) => ({
  ...(await original<typeof import("@/lib/server/auth")>()), requireUser: vi.fn(),
}));
const { requireUser } = await import("@/lib/server/auth");
const { GET } = await import("@/app/api/coach/threads/[id]/route");

const id = (n: number) => `3f1b1a2c-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [A, B, REF, MESSAGE, THREAD] = [id(1), id(2), id(3), id(4), id(5)];
const clock = (a: number) => [{ user_id: A, rules_rev: a }, { user_id: B, rules_rev: 7 }];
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
  const db = makeFakeDb({ tables: { ...catalog(user), account_rules_clock: clock(3) } });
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
    expect(await a.read({ account_rules_clock: clock(3) })).toBe("allowed");
    expect(await a.read({ account_rules_clock: clock(4) })).toBe("unverified");
    expect(await b.read({ account_rules_clock: clock(4) })).toBe("allowed");
  });

  it("claims nothing for a card with no stamp", async () => {
    const a = await scanned(A);
    const { rulesRev: _stamp, ...unstamped } = a.row.tool_calls as Record<string, unknown>;
    expect(await a.read({ account_rules_clock: clock(3) }, unstamped)).toBe("unverified");
  });

  it("judges a re-sent message the same way", async () => {
    const a = await scanned(A);
    const user = { id: MESSAGE, user_id: A, thread_id: THREAD, role: "user", content: "Scanned a barcode", seq: 1, tool_calls: {} };
    const db = makeFakeDb({ tables: { account_rules_clock: clock(4), coach_messages: [user, { ...a.row, seq: 2 }],
      coach_threads: [{ id: THREAD, user_id: A, kind: "chat", deleted_at: null }] } });
    const replay = await runTurn(db.client, db.client, A, turn, { now: () => 0, newId: seqIds([]) });
    expect(verdict(replay.messages)).toBe("unverified");
  });
});
