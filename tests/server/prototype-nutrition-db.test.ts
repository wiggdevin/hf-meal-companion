/**
 * Live database integration regression for the prototype nutrition quick-log and gram-correction
 * contract over the existing route handlers and intake reader.
 *
 * Exercises the real POST /api/log/commit, GET /api/today, GET /api/targets, GET /api/sync/changes,
 * POST /api/sync/ops handlers and `intakeDays` against isolated disposable users and a disposable
 * known-mass catalog food seeded through `tests/log/fixtures.ts`.
 *
 * Gated on HAS_BRANCH && CRAFT_PROTOTYPE_DB === "1".
 */
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LogCommitRequest, LogCommitResponse } from "@/lib/log/contract";
import { ACCOUNT_HEADER } from "@/lib/server/auth";
import { resetRateLimits } from "@/lib/server/ratelimit";
import type { ChangesResponse, OpsResponse } from "@/lib/sync/types";
import { accountHeaderFromCookie } from "../helpers/account-header";
import { adminClient, HAS_BRANCH, resetUser, userClient, type TestUser } from "../helpers/supabase";
import {
  dropCatalogFoods,
  pointRequestClientAtBranch,
  seedCatalogFood,
  sessionCookieFor,
  type Fixture,
} from "../log/fixtures";

// Transitive server modules (lib/server/target-writes.ts, etc.) import "server-only", which throws
// outside a Next server bundle. Only the marker package is stubbed; every route handler and server
// module runs for real against the branch database (same pattern as tests/log/commit.test.ts).
vi.mock("server-only", () => ({}));

const { POST: postLogCommit } = await import("@/app/api/log/commit/route");
const { GET: getToday } = await import("@/app/api/today/route");
const { GET: getTargets } = await import("@/app/api/targets/route");
const { GET: getSyncChanges } = await import("@/app/api/sync/changes/route");
const { POST: postSyncOps } = await import("@/app/api/sync/ops/route");
const { intakeDays } = await import("@/lib/server/expenditure-intake");

const HAS_PROTOTYPE_DB = HAS_BRANCH && process.env.CRAFT_PROTOTYPE_DB === "1";

const TZ = "America/Los_Angeles";
const TARGET_EFFECTIVE_FROM = "2026-12-01";

type TodayBody = {
  date: string;
  zone: string;
  status: "ready" | "needs_profile";
  target: Record<string, unknown> | null;
  totals: {
    local_date: string;
    nutrients: {
      code: string;
      amount: number;
      unit: string;
      itemsWithValue: number;
      itemsTotal: number;
      coverage: number;
    }[];
    micro_coverage_pct: number;
  };
  water: unknown;
  meals: {
    slot: string;
    entry: {
      id: string;
      slot?: string;
      grams: number;
      macros: { kcal: number; protein: number; carbs: number; fat: number };
      at: string;
      items?: {
        id: string;
        seq: number;
        food_ref_id: string;
        grams: number | null;
        qty: number;
        unit: string;
        name: string;
        macros: { kcal: number; protein: number; carbs: number; fat: number };
      }[];
    };
  }[];
};

type TargetsBody = {
  status: "ready" | "needs_profile";
  target: {
    id: string;
    mode: string;
    raisedToFloor: boolean;
    resolved: {
      training: { kcal: number; protein: number; carbs: number; fat: number };
      rest: { kcal: number; protein: number; carbs: number; fat: number };
    };
    revision: Record<string, unknown> | null;
  } | null;
};

type ConflictBody = {
  status: "conflict";
  current_rev: number;
  entity: {
    id: string;
    rev: number;
    items: { id: string; grams: number | string | null; food_ref_id: string }[];
  };
};

function authHeaders(cookie?: string, accountOverride?: string): Record<string, string> {
  if (!cookie) return {};
  const account = accountOverride ? { [ACCOUNT_HEADER]: accountOverride } : accountHeaderFromCookie(cookie);
  return { cookie, ...account };
}

function commitRequest(body: unknown, cookie?: string, accountOverride?: string): Request {
  return new Request("https://app.test/api/log/commit", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders(cookie, accountOverride),
    },
    body: JSON.stringify(body),
  });
}

function todayRequest(date: string, cookie?: string, accountOverride?: string): Request {
  return new Request(`https://app.test/api/today?date=${date}`, {
    headers: authHeaders(cookie, accountOverride),
  });
}

function targetsRequest(date: string, cookie?: string, accountOverride?: string): Request {
  return new Request(`https://app.test/api/targets?date=${date}`, {
    headers: authHeaders(cookie, accountOverride),
  });
}

function changesRequest(since: number, cookie?: string): Request {
  return new Request(`https://app.test/api/sync/changes?since=${since}`, {
    headers: authHeaders(cookie),
  });
}

function syncOpsRequest(ops: Record<string, unknown>[], cookie: string): Request {
  return new Request("https://app.test/api/sync/ops", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...authHeaders(cookie),
    },
    body: JSON.stringify({ ops }),
  });
}

function nutrient(
  nutrients: { code: string; amount: number; itemsWithValue: number; itemsTotal: number; coverage: number }[],
  code: string,
) {
  return nutrients.find((row) => row.code === code);
}

describe.skipIf(!HAS_PROTOTYPE_DB)("prototype nutrition log contract on live database", () => {
  const runTag = randomUUID().slice(0, 8);
  const sourceIdPrefix = `proto-nutrition-${runTag}-`;

  const createdUserIds: string[] = [];

  let prevPublicUrl: string | undefined;
  let prevPublicKey: string | undefined;

  let admin: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let clientA: SupabaseClient;
  let clientB: SupabaseClient;
  let cookieA = "";
  let cookieB = "";
  let chicken: Fixture;
  let targetIdA = "";
  let baselineTargetsA: TargetsBody;
  let baselineTargetRowsA: Record<string, unknown>[];

  async function createDisposableUser(label: "a" | "b"): Promise<{
    user: TestUser;
    client: SupabaseClient;
    cookie: string;
  }> {
    const email = `proto-nutrition-${label}-${runTag}-${randomUUID().slice(0, 8)}@meal-companion.test`;
    const password = `Local-${randomUUID()}-1`;
    const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error || !created.data.user) {
      throw created.error ?? new Error(`failed to create disposable user ${label}`);
    }
    const user: TestUser = { id: created.data.user.id, email, password };
    createdUserIds.push(user.id);
    const client = await userClient(user);
    const cookie = await sessionCookieFor(client);
    return { user, client, cookie };
  }

  function makeCommitPayload(args: {
    entryId: string;
    itemId: string;
    date: string;
    grams: number;
    baseRev?: number;
    slot?: LogCommitRequest["slot"];
    wasEdited?: boolean;
    note?: string;
  }): LogCommitRequest {
    return {
      entry_id: args.entryId,
      ...(args.baseRev !== undefined ? { base_rev: args.baseRev } : {}),
      // 18:30Z is 10:30 PST in America/Los_Angeles (same calendar date).
      eaten_at: `${args.date}T18:30:00.000Z`,
      tz: TZ,
      local_date: args.date,
      slot: args.slot ?? "meal-2",
      method: "search",
      ...(args.note !== undefined ? { note: args.note } : {}),
      items: [
        {
          id: args.itemId,
          seq: 1,
          food_ref_id: chicken.foodRefId,
          qty: args.grams,
          unit: "g",
          grams: args.grams,
          food_revision_id: chicken.revisionId,
          portion_id: null,
          was_edited: args.wasEdited ?? false,
        },
      ],
    };
  }

  async function readTargetRows(userId: string): Promise<Record<string, unknown>[]> {
    const { data, error } = await admin
      .from("target_profiles")
      .select("id, rev, effective_from, kcal_train, kcal_rest, training_macros, rest_macros")
      .eq("user_id", userId)
      .order("rev", { ascending: true });
    if (error) throw error;
    return (data ?? []) as Record<string, unknown>[];
  }

  async function assertTargetsUnchanged(date: string): Promise<void> {
    const resA = await getTargets(targetsRequest(date, cookieA));
    expect(resA.status).toBe(200);
    expect(await resA.json()).toEqual(baselineTargetsA);
    expect(await readTargetRows(userA.id)).toEqual(baselineTargetRowsA);

    const resB = await getTargets(targetsRequest(date, cookieB));
    expect(resB.status).toBe(200);
    expect(await resB.json()).toEqual({ status: "needs_profile", target: null });
    expect(await readTargetRows(userB.id)).toEqual([]);
  }

  beforeAll(async () => {
    prevPublicUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    prevPublicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    pointRequestClientAtBranch();
    admin = adminClient();

    const [a, b] = await Promise.all([createDisposableUser("a"), createDisposableUser("b")]);
    ({ user: userA, client: clientA, cookie: cookieA } = a);
    ({ user: userB, client: clientB, cookie: cookieB } = b);

    const settings = await admin.from("user_settings").upsert(
      [
        { user_id: userA.id, first_opened_at: "2026-12-01T00:00:00Z", time_zone: TZ },
        { user_id: userB.id, first_opened_at: "2026-12-01T00:00:00Z", time_zone: TZ },
      ],
      { onConflict: "user_id" },
    );
    expect(settings.error).toBeNull();

    const seededTarget = await admin
      .from("target_profiles")
      .insert({
        user_id: userA.id,
        effective_from: TARGET_EFFECTIVE_FROM,
        rev: 1,
        kcal_train: 2200,
        kcal_rest: 1900,
        authored_by: "user",
        mode: "grams",
        protein_g: 140,
        fat_g: 70,
        carb_g: 252,
        kcal_min: 1200,
        protein_g_min: 120,
        fat_g_min: 50,
        carb_g_min: 0,
        goal_rate_bp_week: 0,
        target_source: "derived",
        training_macros: { kcal: 2200, protein: 140, carbs: 252, fat: 70 },
        rest_macros: { kcal: 1900, protein: 140, carbs: 177, fat: 70 },
        input_weight_kg: 72,
        input_weight_source: "onboarding",
        input_training_weekdays: [1, 3, 5],
        input_activity_level: "moderate",
        input_goal: "maintain",
        formula_name: "profile-energy-v1",
      })
      .select("id")
      .single();
    expect(seededTarget.error).toBeNull();
    targetIdA = seededTarget.data!.id as string;

    // Exact half-integer macros at 100 g, 150 g, 200 g, 250 g, 300 g so float rounding never drifts.
    chicken = await seedCatalogFood(admin, userA.id, {
      sourceId: `${sourceIdPrefix}chicken`,
      description: `Prototype chicken breast ${runTag}`,
      per100g: {
        energy_kcal: 165,
        protein: 31,
        carbohydrate: 0,
        fat_total: 3.6,
        fiber_total: 0,
        iron: 1,
      },
      portions: [{ description: "100 g serving", gram_weight: 100, is_default: true, seq: 1 }],
    });

    const initialTargetsRes = await getTargets(targetsRequest("2026-12-13", cookieA));
    expect(initialTargetsRes.status).toBe(200);
    baselineTargetsA = (await initialTargetsRes.json()) as TargetsBody;
    expect(baselineTargetsA.status).toBe("ready");
    expect(baselineTargetsA.target?.id).toBe(targetIdA);
    baselineTargetRowsA = await readTargetRows(userA.id);
    expect(baselineTargetRowsA).toHaveLength(1);
  });

  afterAll(async () => {
    try {
      if (admin) {
        for (const id of createdUserIds) {
          await resetUser(id);
        }
        await dropCatalogFoods(admin, sourceIdPrefix);
        for (const id of createdUserIds) {
          const deleted = await admin.auth.admin.deleteUser(id);
          if (deleted.error) throw deleted.error;
        }
      }
    } finally {
      if (prevPublicUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = prevPublicUrl;
      if (prevPublicKey === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      else process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = prevPublicKey;
    }
  });

  beforeEach(() => {
    resetRateLimits();
  });

  it("quick-logs a known-mass catalog food, corrects grams via same entry_id + base_rev, recalculates energy, and leaves targets unaffected", async () => {
    const date = "2026-12-13";
    const entryId = randomUUID();
    const itemId = randomUUID();

    // 1. Create (quick log) at 100 g -> rev 1, 165 kcal, 31 g protein, 3.6 g fat.
    const createBody = makeCommitPayload({ entryId, itemId, date, grams: 100 });
    const createRes = await postLogCommit(commitRequest(createBody, cookieA));
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as LogCommitResponse;
    expect(created).toMatchObject({ status: "ok", entry_id: entryId, rev: 1 });
    expect(created.items).toHaveLength(1);
    expect(created.items[0]).toMatchObject({
      id: itemId,
      entry_id: entryId,
      seq: 1,
      food_ref_id: chicken.foodRefId,
      qty: 100,
      unit: "g",
      grams: 100,
      food_revision_id: chicken.revisionId,
      portion_id: null,
      was_edited: false,
    });
    expect(created.items[0].snapshot.energy_kcal?.amount).toBe(165);
    expect(created.items[0].snapshot.protein?.amount).toBe(31);
    expect(created.items[0].snapshot.fat_total?.amount).toBe(3.6);
    expect(nutrient(created.totals.nutrients, "energy_kcal")).toMatchObject({
      amount: 165,
      itemsWithValue: 1,
      itemsTotal: 1,
      coverage: 1,
    });
    expect(nutrient(created.totals.nutrients, "protein")).toMatchObject({
      amount: 31,
      itemsWithValue: 1,
      itemsTotal: 1,
      coverage: 1,
    });

    // 2. GET /api/today reflects the created entry, energy, and unchanged target.
    const todayAfterCreateRes = await getToday(todayRequest(date, cookieA));
    expect(todayAfterCreateRes.status).toBe(200);
    const todayAfterCreate = (await todayAfterCreateRes.json()) as TodayBody;
    expect(todayAfterCreate.date).toBe(date);
    expect(todayAfterCreate.status).toBe("ready");
    expect(todayAfterCreate.target).toEqual(baselineTargetsA.target);
    expect(todayAfterCreate.meals).toHaveLength(1);
    expect(todayAfterCreate.meals[0]).toMatchObject({
      slot: "meal-2",
      entry: {
        id: entryId,
        grams: 100,
        macros: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 },
      },
    });
    expect(nutrient(todayAfterCreate.totals.nutrients, "energy_kcal")).toMatchObject({
      amount: 165,
      itemsWithValue: 1,
      itemsTotal: 1,
      coverage: 1,
    });

    // 3. Replaying the exact create is idempotent (same rev 1, single row, unchanged energy).
    const replayCreateRes = await postLogCommit(commitRequest(createBody, cookieA));
    expect(replayCreateRes.status).toBe(200);
    const replayedCreate = (await replayCreateRes.json()) as LogCommitResponse;
    expect(replayedCreate).toMatchObject({
      status: "ok",
      replayed: true,
      entry_id: entryId,
      rev: 1,
    });
    expect(nutrient(replayedCreate.totals.nutrients, "energy_kcal")?.amount).toBe(165);

    // 4. Direct gram correction: same entry_id + same itemId + base_rev: 1 -> rev 2, 250 g, 412.5 kcal.
    const editBody = makeCommitPayload({
      entryId,
      itemId,
      date,
      grams: 250,
      baseRev: 1,
      wasEdited: true,
    });
    const editRes = await postLogCommit(commitRequest(editBody, cookieA));
    expect(editRes.status).toBe(200);
    const edited = (await editRes.json()) as LogCommitResponse;
    expect(edited).toMatchObject({ status: "ok", entry_id: entryId, rev: 2 });
    expect(edited.replayed).toBeUndefined();
    expect(edited.items).toHaveLength(1);
    expect(edited.items[0]).toMatchObject({
      id: itemId,
      entry_id: entryId,
      seq: 1,
      food_ref_id: chicken.foodRefId,
      qty: 250,
      unit: "g",
      grams: 250,
      food_revision_id: chicken.revisionId,
      was_edited: true,
    });
    expect(edited.items[0].snapshot.energy_kcal?.amount).toBe(412.5);
    expect(edited.items[0].snapshot.protein?.amount).toBe(77.5);
    expect(edited.items[0].snapshot.fat_total?.amount).toBe(9);
    expect(nutrient(edited.totals.nutrients, "energy_kcal")).toMatchObject({
      amount: 412.5,
      itemsWithValue: 1,
      itemsTotal: 1,
      coverage: 1,
    });
    expect(nutrient(edited.totals.nutrients, "protein")).toMatchObject({
      amount: 77.5,
      itemsWithValue: 1,
      itemsTotal: 1,
      coverage: 1,
    });

    // 5. GET /api/today shows the single entry updated in place with recalculated energy & macros.
    const todayAfterEditRes = await getToday(todayRequest(date, cookieA));
    expect(todayAfterEditRes.status).toBe(200);
    const todayAfterEdit = (await todayAfterEditRes.json()) as TodayBody;
    expect(todayAfterEdit.meals).toHaveLength(1);
    expect(todayAfterEdit.meals[0]).toMatchObject({
      slot: "meal-2",
      entry: {
        id: entryId,
        grams: 250,
        macros: { kcal: 412.5, protein: 77.5, carbs: 0, fat: 9 },
      },
    });
    expect(todayAfterEdit.meals[0].entry.items).toHaveLength(1);
    expect(todayAfterEdit.meals[0].entry.items?.[0]).toMatchObject({
      seq: 1,
      food_ref_id: chicken.foodRefId,
      grams: 250,
      name: chicken.description,
      macros: { kcal: 412.5, protein: 77.5, carbs: 0, fat: 9 },
    });
    expect(nutrient(todayAfterEdit.totals.nutrients, "energy_kcal")).toMatchObject({
      amount: 412.5,
      itemsWithValue: 1,
      itemsTotal: 1,
      coverage: 1,
    });

    // 6. GET /api/sync/changes exposes rev 2 and the real log_items UUID needed for direct reload edits.
    const changesRes = await getSyncChanges(changesRequest(0, cookieA));
    expect(changesRes.status).toBe(200);
    const changesBody = (await changesRes.json()) as ChangesResponse;
    const entryChanges = changesBody.changes.filter(
      (change) => change.entity === "log_entries" && change.entity_key === entryId,
    );
    expect(entryChanges.map((change) => change.rev)).toEqual([1, 2]);
    const latestCurrent = entryChanges.at(-1)?.current as {
      rev: number;
      items: { id: string; grams: number; was_edited: boolean }[];
    };
    expect(latestCurrent.rev).toBe(2);
    expect(latestCurrent.items).toHaveLength(1);
    expect(latestCurrent.items[0]).toMatchObject({
      id: itemId,
      grams: 250,
      was_edited: true,
    });

    // 7. Re-sending the already-applied base_rev: 1 hits the deterministic opIdFor receipt ->
    //    200 replayed: true with the stored rev-2 (250 g / 412.5 kcal) row untouched.
    const replayEditRes = await postLogCommit(
      commitRequest(makeCommitPayload({ entryId, itemId, date, grams: 350, baseRev: 1, wasEdited: true }), cookieA),
    );
    expect(replayEditRes.status).toBe(200);
    const replayedEdit = (await replayEditRes.json()) as LogCommitResponse;
    expect(replayedEdit).toMatchObject({
      status: "ok",
      replayed: true,
      entry_id: entryId,
      rev: 2,
    });
    expect(replayedEdit.items[0].grams).toBe(250);
    expect(replayedEdit.items[0].snapshot.energy_kcal?.amount).toBe(412.5);

    // 8. Targets are completely unaffected by quick logging and gram corrections.
    await assertTargetsUnchanged(date);
  });

  it("returns 409 conflict for stale base_rev updates, preserves stored grams/energy, and allows retry at current_rev", async () => {
    const date = "2026-12-12";
    const entryId = randomUUID();
    const itemId = randomUUID();

    // 1. Create at 100 g (rev 1, 165 kcal).
    const createRes = await postLogCommit(
      commitRequest(makeCommitPayload({ entryId, itemId, date, grams: 100 }), cookieA),
    );
    expect(createRes.status).toBe(200);
    expect(((await createRes.json()) as LogCommitResponse).rev).toBe(1);

    // 2. Unseen mismatched base_rev (7 vs current 1) -> 409 conflict with full entity, writes nothing.
    const wrongRevRes = await postLogCommit(
      commitRequest(
        makeCommitPayload({ entryId, itemId, date, grams: 400, baseRev: 7, wasEdited: true }),
        cookieA,
      ),
    );
    expect(wrongRevRes.status).toBe(409);
    const wrongRev = (await wrongRevRes.json()) as ConflictBody;
    expect(wrongRev.status).toBe("conflict");
    expect(wrongRev.current_rev).toBe(1);
    expect(wrongRev.entity.id).toBe(entryId);
    expect(wrongRev.entity.rev).toBe(1);
    expect(wrongRev.entity.items).toHaveLength(1);
    expect(Number(wrongRev.entity.items[0].grams)).toBe(100);

    // 3. Another client/device updates rev 1 -> rev 2 (150 g, 247.5 kcal) via POST /api/sync/ops.
    const concurrentRes = await postSyncOps(
      syncOpsRequest(
        [
          {
            user_id: userA.id,
            op_id: randomUUID(),
            entity: "log_entries",
            entity_id: entryId,
            kind: "update",
            base_rev: 1,
            client_ts: `${date}T19:00:00.000Z`,
            payload: {
              note: null,
              media_ref: null,
              eaten_at: `${date}T18:30:00.000Z`,
              tz: TZ,
              local_date: date,
              slot: "meal-2",
              method: "search",
              items: [
                {
                  id: itemId,
                  seq: 1,
                  food_ref_id: chicken.foodRefId,
                  qty: 150,
                  unit: "g",
                  grams: 150,
                  food_revision_id: chicken.revisionId,
                  portion_id: null,
                  was_edited: true,
                  confidence: null,
                  snapshot: null,
                },
              ],
            },
          },
        ],
        cookieA,
      ),
    );
    expect(concurrentRes.status).toBe(200);
    const concurrentBody = (await concurrentRes.json()) as OpsResponse;
    expect(concurrentBody.results).toHaveLength(1);
    expect(concurrentBody.results[0]).toMatchObject({ status: "applied", rev: 2 });

    // 4. Stale POST /api/log/commit with base_rev: 1 (unseen opIdFor) -> 409 conflict with current_rev: 2.
    const staleRes = await postLogCommit(
      commitRequest(
        makeCommitPayload({ entryId, itemId, date, grams: 300, baseRev: 1, wasEdited: true }),
        cookieA,
      ),
    );
    expect(staleRes.status).toBe(409);
    const stale = (await staleRes.json()) as ConflictBody;
    expect(stale.status).toBe("conflict");
    expect(stale.current_rev).toBe(2);
    expect(stale.entity.id).toBe(entryId);
    expect(stale.entity.rev).toBe(2);
    expect(stale.entity.items).toHaveLength(1);
    expect(Number(stale.entity.items[0].grams)).toBe(150);

    // 5. GET /api/today still reports 150 g / 247.5 kcal (neither conflicted request wrote).
    const todayStaleRes = await getToday(todayRequest(date, cookieA));
    expect(todayStaleRes.status).toBe(200);
    const todayStale = (await todayStaleRes.json()) as TodayBody;
    expect(todayStale.meals).toHaveLength(1);
    expect(todayStale.meals[0].entry).toMatchObject({
      id: entryId,
      grams: 150,
      macros: { kcal: 247.5, protein: 46.5, carbs: 0, fat: 5.4 },
    });
    expect(nutrient(todayStale.totals.nutrients, "energy_kcal")?.amount).toBe(247.5);

    // 6. Retrying with current_rev (base_rev: 2) succeeds -> rev 3, 300 g, 495 kcal.
    const retryRes = await postLogCommit(
      commitRequest(
        makeCommitPayload({ entryId, itemId, date, grams: 300, baseRev: stale.current_rev, wasEdited: true }),
        cookieA,
      ),
    );
    expect(retryRes.status).toBe(200);
    const retried = (await retryRes.json()) as LogCommitResponse;
    expect(retried).toMatchObject({ status: "ok", entry_id: entryId, rev: 3 });
    expect(retried.items[0].grams).toBe(300);
    expect(retried.items[0].snapshot.energy_kcal?.amount).toBe(495);
    expect(nutrient(retried.totals.nutrients, "energy_kcal")?.amount).toBe(495);

    await assertTargetsUnchanged(date);
  });

  it("enforces strict account isolation across handlers, intakeDays, and RLS queries", async () => {
    const date = "2026-12-11";
    const entryId = randomUUID();
    const itemId = randomUUID();

    // Account A logs 100 g then corrects to 200 g (330 kcal, rev 2).
    const createRes = await postLogCommit(
      commitRequest(makeCommitPayload({ entryId, itemId, date, grams: 100 }), cookieA),
    );
    expect(createRes.status).toBe(200);
    const editRes = await postLogCommit(
      commitRequest(
        makeCommitPayload({ entryId, itemId, date, grams: 200, baseRev: 1, wasEdited: true }),
        cookieA,
      ),
    );
    expect(editRes.status).toBe(200);
    expect(((await editRes.json()) as LogCommitResponse).rev).toBe(2);

    // 1. Unauthenticated requests are refused with 401.
    expect((await postLogCommit(commitRequest(makeCommitPayload({ entryId, itemId, date, grams: 50 })))).status).toBe(401);
    expect((await getToday(todayRequest(date))).status).toBe(401);
    expect((await getTargets(targetsRequest(date))).status).toBe(401);

    // 2. Mismatched account header (Account B cookie claiming Account A) -> 409 account_mismatch.
    for (const res of [
      await postLogCommit(commitRequest(makeCommitPayload({ entryId, itemId, date, grams: 50, baseRev: 2 }), cookieB, userA.id)),
      await getToday(todayRequest(date, cookieB, userA.id)),
      await getTargets(targetsRequest(date, cookieB, userA.id)),
    ]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: "account_mismatch" });
    }

    // 3. Account B sees zero meals, zero totals, no target, and zero sync changes.
    const bTodayRes = await getToday(todayRequest(date, cookieB));
    expect(bTodayRes.status).toBe(200);
    const bToday = (await bTodayRes.json()) as TodayBody;
    expect(bToday).toMatchObject({
      date,
      status: "needs_profile",
      target: null,
      meals: [],
    });
    expect(bToday.totals.nutrients).toEqual([]);

    const bChangesRes = await getSyncChanges(changesRequest(0, cookieB));
    expect(bChangesRes.status).toBe(200);
    expect(((await bChangesRes.json()) as ChangesResponse).changes).toEqual([]);

    // 4. Account B cannot update or recreate under Account A's entry_id (both answer 410 gone).
    const bUpdateRes = await postLogCommit(
      commitRequest(
        makeCommitPayload({ entryId, itemId, date, grams: 999, baseRev: 2, wasEdited: true }),
        cookieB,
      ),
    );
    expect(bUpdateRes.status).toBe(410);
    expect(await bUpdateRes.json()).toMatchObject({ status: "gone" });

    const bCreateRes = await postLogCommit(
      commitRequest(makeCommitPayload({ entryId, itemId: randomUUID(), date, grams: 999 }), cookieB),
    );
    expect(bCreateRes.status).toBe(410);
    expect(await bCreateRes.json()).toMatchObject({ status: "gone" });

    // 5. Account B's intakeDays and raw RLS table/view queries return empty.
    expect(await intakeDays(clientB, userB.id, date, date)).toEqual([]);
    const [bEntries, bItems, bEnergy, bTotals, bTargets] = await Promise.all([
      clientB.from("log_entries").select("id").eq("id", entryId),
      clientB.from("log_items").select("id").eq("entry_id", entryId),
      clientB.from("daily_energy").select("*").eq("local_date", date),
      clientB.from("daily_totals").select("*").eq("local_date", date),
      clientB.from("target_profiles").select("id"),
    ]);
    for (const query of [bEntries, bItems, bEnergy, bTotals, bTargets]) {
      expect(query.error).toBeNull();
      expect(query.data).toEqual([]);
    }

    // 6. Account A's entry and targets remain intact.
    const aTodayRes = await getToday(todayRequest(date, cookieA));
    expect(aTodayRes.status).toBe(200);
    const aToday = (await aTodayRes.json()) as TodayBody;
    expect(aToday.meals).toHaveLength(1);
    expect(aToday.meals[0].entry).toMatchObject({
      id: entryId,
      grams: 200,
      macros: { kcal: 330, protein: 62, carbs: 0, fat: 7.2 },
    });
    await assertTargetsUnchanged(date);
  });

  it("keeps intakeDays absent for days with an unlogged eaten slot and for missing days, while reporting recalculated logged energy", async () => {
    const loggedDay = "2026-12-14";
    const eatenUnloggedWithLogDay = "2026-12-15";
    const eatenUnloggedOnlyDay = "2026-12-16";
    const missingDay = "2026-12-17";

    // 1. loggedDay: quick-log 100 g then correct via base_rev: 1 to 250 g (412.5 kcal).
    const loggedEntryId = randomUUID();
    const loggedItemId = randomUUID();
    expect(
      (await postLogCommit(commitRequest(makeCommitPayload({ entryId: loggedEntryId, itemId: loggedItemId, date: loggedDay, grams: 100 }), cookieA))).status,
    ).toBe(200);
    expect(
      (
        await postLogCommit(
          commitRequest(
            makeCommitPayload({
              entryId: loggedEntryId,
              itemId: loggedItemId,
              date: loggedDay,
              grams: 250,
              baseRev: 1,
              wasEdited: true,
            }),
            cookieA,
          ),
        )
      ).status,
    ).toBe(200);

    // 2. eatenUnloggedWithLogDay: log meal-2 (100 g -> 165 kcal in daily_energy) AND mark meal-1
    //    eaten + day_complete_at on plan_days without any log entry under meal-1.
    expect(
      (
        await postLogCommit(
          commitRequest(
            makeCommitPayload({
              entryId: randomUUID(),
              itemId: randomUUID(),
              date: eatenUnloggedWithLogDay,
              slot: "meal-2",
              grams: 100,
            }),
            cookieA,
          ),
        )
      ).status,
    ).toBe(200);

    // 3. Mark eaten slots on eatenUnloggedWithLogDay and eatenUnloggedOnlyDay via POST /api/sync/ops.
    const planOpsRes = await postSyncOps(
      syncOpsRequest(
        [
          {
            user_id: userA.id,
            op_id: randomUUID(),
            entity: "plan_days",
            entity_id: eatenUnloggedWithLogDay,
            kind: "create",
            base_rev: null,
            client_ts: `${eatenUnloggedWithLogDay}T21:00:00.000Z`,
            payload: {
              local_date: eatenUnloggedWithLogDay,
              eaten_slots: {
                "meal-1": {
                  eaten_at: `${eatenUnloggedWithLogDay}T16:00:00.000Z`,
                  changed_at: `${eatenUnloggedWithLogDay}T16:00:00.000Z`,
                },
              },
              day_complete_at: `${eatenUnloggedWithLogDay}T21:00:00.000Z`,
            },
          },
          {
            user_id: userA.id,
            op_id: randomUUID(),
            entity: "plan_days",
            entity_id: eatenUnloggedOnlyDay,
            kind: "create",
            base_rev: null,
            client_ts: `${eatenUnloggedOnlyDay}T21:00:00.000Z`,
            payload: {
              local_date: eatenUnloggedOnlyDay,
              eaten_slots: {
                "meal-1": {
                  eaten_at: `${eatenUnloggedOnlyDay}T16:00:00.000Z`,
                  changed_at: `${eatenUnloggedOnlyDay}T16:00:00.000Z`,
                },
              },
            },
          },
        ],
        cookieA,
      ),
    );
    expect(planOpsRes.status).toBe(200);
    const planOpsBody = (await planOpsRes.json()) as OpsResponse;
    expect(planOpsBody.results.every((result) => result.status === "applied")).toBe(true);

    // Confirm eatenUnloggedWithLogDay really has a live daily_energy row (165 kcal) on GET /api/today.
    const partialTodayRes = await getToday(todayRequest(eatenUnloggedWithLogDay, cookieA));
    expect(partialTodayRes.status).toBe(200);
    const partialToday = (await partialTodayRes.json()) as TodayBody;
    expect(nutrient(partialToday.totals.nutrients, "energy_kcal")?.amount).toBe(165);

    // Confirm missingDay has no logged meals or totals on GET /api/today.
    const missingTodayRes = await getToday(todayRequest(missingDay, cookieA));
    expect(missingTodayRes.status).toBe(200);
    const missingToday = (await missingTodayRes.json()) as TodayBody;
    expect(missingToday.meals).toEqual([]);
    expect(missingToday.totals.nutrients).toEqual([]);

    // 4. intakeDays (both RLS user client and admin) reports ONLY loggedDay at its recalculated
    //    412.5 kcal. Unlogged eaten-slot days (even with another logged slot and day_complete_at)
    //    and missing days remain absent — never coerced to 0 or partial intake.
    const expectedWindow = [
      {
        date: loggedDay,
        kcal: 412.5,
        energyCoverage: 1,
        userMarkedComplete: false,
      },
    ];
    const rlsWindow = await intakeDays(clientA, userA.id, loggedDay, missingDay);
    expect(rlsWindow).toEqual(expectedWindow);
    expect(rlsWindow.map((day) => day.date)).not.toContain(eatenUnloggedWithLogDay);
    expect(rlsWindow.map((day) => day.date)).not.toContain(eatenUnloggedOnlyDay);
    expect(rlsWindow.map((day) => day.date)).not.toContain(missingDay);

    expect(await intakeDays(admin, userA.id, loggedDay, missingDay)).toEqual(expectedWindow);
    expect(await intakeDays(clientB, userB.id, loggedDay, missingDay)).toEqual([]);

    await assertTargetsUnchanged(loggedDay);
  });
});
