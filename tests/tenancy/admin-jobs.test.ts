/** Spec 3.5 cron-job tenancy: every write to an owned table must carry its row's user id. */
import "./local-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HAS_BRANCH, HAS_DB, adminClient, runSql, type TestUser } from "../helpers/supabase";
import manifest from "./table-ops.json";
import {
  ouraFetch, seedEatsUserFood, seedEstimatorHistory, seedIntake, seedOuraSource, uncoveredReviewDays,
} from "./job-fixtures";
import { weekStartOf } from "@/lib/server/jobs";
import { cronReq, mustInsert, pair, rowsOf } from "./_admin-canary-helpers";

type Write = { table: string; op: string; rows: Record<string, unknown>[]; filters: Record<string, unknown> };
const writes: Write[] = [];
const wrap = <T extends object>(obj: T, w: Write, isTable = false): T => new Proxy(obj, { get(t, p) {
  const v = Reflect.get(t, p) as unknown;
  if (typeof v !== "function") return v;
  if (p === "then" || p === "catch" || p === "finally") return v.bind(t);
  return (...args: unknown[]) => {
    if (isTable && ["insert", "upsert", "update", "delete"].includes(p as string)) {
      const rows = p === "delete" ? [] : ([args[0]].flat() as Record<string, unknown>[]);
      const next: Write = { table: w.table, op: p as string, rows, filters: {} };
      writes.push(next);
      return wrap((v as (...a: unknown[]) => object).apply(t, args), next);
    }
    if ((p === "eq" || p === "match") && args.length > 0) {
      Object.assign(w.filters, p === "eq" ? { [args[0] as string]: args[1] } : args[0]);
    }
    const r = (v as (...a: unknown[]) => unknown).apply(t, args);
    return r !== null && typeof r === "object" ? wrap(r as object, w) : r;
  };
} }) as T;
const recording = (client: SupabaseClient): SupabaseClient => new Proxy(client, { get(t, p) {
  if (p === "from") return (table: string) => wrap(t.from(table), { table, op: "", rows: [], filters: {} }, true);
  if (p === "rpc") return (name: string, args: Record<string, unknown> = {}, ...rest: unknown[]) => {
    writes.push({ table: `rpc:${name}`, op: "rpc", rows: [args], filters: {} });
    return (t.rpc as (...a: unknown[]) => unknown)(name, args, ...rest);
  };
  const v = Reflect.get(t, p) as unknown;
  return typeof v === "function" ? v.bind(t) : v;
} });

const reviewPrompts = new Map<string, string>();
const candidateFilter = vi.hoisted(() => ({ ids: null as string[] | null }));
vi.mock("@/lib/server/jobs", async (orig) => {
  const real = await orig<typeof import("@/lib/server/jobs")>();
  const filter = async function* <T>(src: AsyncIterable<T>, idOf: (x: T) => string) {
    for await (const x of src) if (candidateFilter.ids === null || candidateFilter.ids.includes(idOf(x))) yield x;
  };
  return {
    ...real,
    accountIds: (...a: Parameters<typeof real.accountIds>) => filter(real.accountIds(...a), (id) => id),
    accountZones: (...a: Parameters<typeof real.accountZones>) => filter(real.accountZones(...a), (u) => u.userId),
    inWeeklyReviewWindow: () => true, weeklyReviewDue: () => true,
  };
});
vi.mock("@/lib/ai/adapter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/adapter")>()),
  generateStructured: vi.fn(async (r: { userId: string; payload: { parts: readonly { text?: string }[] } }) => {
    reviewPrompts.set(r.userId, r.payload.parts.map((p) => p.text ?? "").join("\n"));
    return { wentWell: "logging", focus: "protein" };
  }),
}));
vi.mock("@/lib/server/admin", async (orig) => {
  const real = await orig<typeof import("@/lib/server/admin")>();
  return { ...real, adminClient: () => recording(real.adminClient()) };
});

const { POST: estimateJob } = await import("@/app/api/jobs/estimate/route");
const { POST: proposalJob } = await import("@/app/api/jobs/weekly-proposal/route");
const { POST: ouraJob } = await import("@/app/api/jobs/oura-pull/route");
const { POST: reviewJob } = await import("@/app/api/jobs/weekly-review/route");
const { POST: sweepJob } = await import("@/app/api/jobs/media-sweep/route");
const { POST: facetWarmJob } = await import("@/app/api/jobs/facet-warm/route");
const { POST: spendSweepJob } = await import("@/app/api/jobs/spend-sweep/route");
const { resetRateLimits } = await import("@/lib/server/ratelimit");

const db = () => adminClient();
const OWNED = new Set(Object.keys(manifest));
const SERVER_ONLY_RPCS = new Set(["rpc:claim_job_cursor", "rpc:ai_spend_sweep"]);
const SECRET = `tenancy-${crypto.randomUUID()}`;
const REAL_FETCH = globalThis.fetch;
const [A_KCAL, B_KCAL, A_STEPS, B_STEPS] = [2000, 2600, 1111, 424_242];
const cron = () => cronReq("/api/jobs", SECRET);
const uploadJpeg = async (bucket: string, path: string) => {
  const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
  expect((await db().storage.from(bucket).upload(path, blob, { contentType: "image/jpeg" })).error).toBeNull();
};
const scopedUser = (w: Write): string | null => {
  if (w.op === "rpc") return (w.rows[0]?.p_user_id ?? w.rows[0]?.p_user ?? null) as string | null;
  const fromRows = [...new Set(w.rows.map((r) => r.user_id))];
  if (w.rows.length > 0 && fromRows.length === 1 && typeof fromRows[0] === "string") return fromRows[0];
  return (w.filters.user_id as string | undefined) ?? null;
};

describe.skipIf(!HAS_BRANCH || !HAS_DB)("cron jobs write only for the user they read", () => {
  const c = pair({
    purge: true,
    setup: async ({ a, b }) => {
      vi.stubEnv("HEALTH_TOKEN_KEY", Buffer.alloc(32, 7).toString("base64"));
      await seedEstimatorHistory(a.id, A_KCAL, 60);
      await seedEstimatorHistory(b.id, B_KCAL, 80);
      await seedOuraSource(a.id, "token-a");
      await seedOuraSource(b.id, "token-b");
      await seedEatsUserFood(a.id, "tenancy facet food A");
      await seedEatsUserFood(b.id, "tenancy facet food B");
      vi.stubGlobal("fetch", ouraFetch({ "token-a": A_STEPS, "token-b": B_STEPS }, REAL_FETCH));
    },
    teardown: () => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); },
  });
  let a: TestUser;
  let b: TestUser;
  const runFiltered = async (job: (r: Request) => Promise<Response>) => {
    candidateFilter.ids = [a.id, b.id];
    try { return await job(cron()); } finally { candidateFilter.ids = null; }
  };

  async function assertEveryWriteScoped(): Promise<void> {
    const owned = writes.filter((w) => (w.op === "rpc" && !SERVER_ONLY_RPCS.has(w.table)) || OWNED.has(w.table));
    const unscoped: Write[] = [];
    for (const w of owned) {
      if (scopedUser(w) !== null) continue;
      const [table, id] = w.table === "rpc:ai_spend_settle" && typeof w.rows[0]?.p_reservation_id === "string"
        ? ["ai_spend_reservations", w.rows[0].p_reservation_id]
        : [w.table, typeof w.filters.id === "string" ? w.filters.id : null];
      if (!id) { unscoped.push(w); continue; }
      const { data, error } = await db().from(table).select("user_id").eq("id", id).maybeSingle();
      if (error) throw new Error(`read ${table}: ${error.message}`);
      const owner = (data as { user_id?: string } | null)?.user_id ?? null;
      if (owner !== a.id && owner !== b.id) unscoped.push(w);
    }
    expect(unscoped).toEqual([]);
  }

  beforeEach(async () => {
    ({ a, b } = c);
    writes.length = 0;
    resetRateLimits();
    vi.stubEnv("CRON_SECRET", SECRET);
    vi.stubEnv("ESTIMATOR_ENABLED", "1");
    vi.stubEnv("HEALTH_INGEST_ENABLED", "1");
    for (const id of [a.id, b.id]) {
      const { error } = await db().from("job_runs").delete().eq("user_id", id);
      if (error) throw new Error(error.message);
    }
  });

  it("estimate: each user's estimate is written under that user, from that user's data", async () => {
    expect((await estimateJob(cron())).status).toBe(200);
    await assertEveryWriteScoped();
    for (const [user, kcal] of [[a, A_KCAL], [b, B_KCAL]] as const) {
      const list = await rowsOf("expenditure_estimates", user.id);
      expect(list.map((r) => r.status)).toContain("estimating");
      expect(list.every((r) => Math.round(Number(r.intake_avg_kcal)) === kcal)).toBe(true);
    }
  });

  it("weekly-proposal: each proposal belongs to its user and rests on that user's estimate", async () => {
    expect((await proposalJob(cron())).status).toBe(200);
    await assertEveryWriteScoped();
    for (const [user, kcal] of [[a, A_KCAL], [b, B_KCAL]] as const) {
      const proposals = await rowsOf("target_proposals", user.id);
      expect(proposals).toHaveLength(1);
      const est = await db().from("expenditure_estimates")
        .select("user_id, intake_avg_kcal").eq("id", proposals[0].based_on_estimate_id).single();
      expect(est.error).toBeNull();
      expect(est.data?.user_id).toBe(user.id);
      expect(Math.round(Number(est.data?.intake_avg_kcal))).toBe(kcal);
    }
  });

  it("oura-pull: each user's pulled steps land under that user only", async () => {
    const res = await ouraJob(cron());
    expect(res.status).toBe(200);
    const body = await res.json() as { results: { user_id: string; inserted: number }[] };
    for (const id of [a.id, b.id]) expect(body.results.find((r) => r.user_id === id)?.inserted).toBeGreaterThan(0);
    await assertEveryWriteScoped();
    const steps = async (id: string) => (await rowsOf("health_samples", id, "type, value"))
      .filter((r) => r.type === "step_count").map((r) => Number(r.value));
    expect(await steps(a.id)).toEqual([A_STEPS]);
    expect(await steps(b.id)).toEqual([B_STEPS]);
  });

  it("media-sweep: tombstones only expired drafts, never another account's live object", async () => {
    const put = async (owner: string, createdAt: string) => {
      const key = `${owner}/${crypto.randomUUID()}.jpg`;
      await uploadJpeg("media", key);
      await mustInsert("media_objects", { path: `media/${key}`, user_id: owner, kind: "image", bytes: 3, created_at: createdAt });
      return { key, path: `media/${key}` };
    };
    const expiredA = await put(a.id, "2020-01-01T00:00:00Z");
    const liveB = await put(b.id, new Date().toISOString());
    const before = await rowsOf("media_objects", b.id);
    expect((await sweepJob(cron())).status).toBe(200);
    const tomb = await db().from("media_objects").select("user_id, deleted_at").eq("path", expiredA.path).single();
    expect(tomb.data?.user_id).toBe(a.id);
    expect(tomb.data?.deleted_at).not.toBeNull();
    expect(await rowsOf("media_objects", b.id)).toEqual(before);
    expect((await db().storage.from("media").download(liveB.key)).error).toBeNull();
    const tombstoned = writes.filter((w) => w.table === "media_objects" && w.op === "update").map((w) => w.filters.path);
    expect(tombstoned).toContain(expiredA.path);
    expect(tombstoned).not.toContain(liveB.path);
  });

  it("media-sweep: clears only day-old community files that no profile or post of any status holds", async () => {
    const social = db().schema("social");
    const profileId = crypto.randomUUID();
    const bucket = db().storage.from("social-media");
    const put = async (name: string) => {
      const path = `${profileId}/${name}.jpg`;
      await uploadJpeg("social-media", path);
      return path;
    };
    expect((await social.from("profiles").insert({
      public_profile_id: profileId, user_id: b.id, handle: `t_${profileId.slice(0, 8)}`, display_name: "Sweep", is_adult: true,
    })).error).toBeNull();
    const avatar = await put("avatar");
    expect((await social.from("profiles").update({ avatar_path: avatar }).eq("public_profile_id", profileId)).error).toBeNull();
    const held = [avatar];
    for (const status of ["published", "pending_review", "rejected", "removed"]) {
      const media = await put(status);
      held.push(media);
      expect((await social.from("posts").insert({
        author_profile_id: profileId, kind: "photo", caption: "c", media_path: media, tribe: "sweet", status, spectrum_score: 80,
      })).error).toBeNull();
    }
    await put("orphan");
    await runSql(`update storage.objects set created_at = now() - interval '2 days'
      where bucket_id = 'social-media' and name like '${profileId}/%'`);
    held.push(await put("fresh-draft"));
    const res = await sweepJob(cron());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ failed: 0 });
    expect(((await bucket.list(profileId)).data ?? []).map((f) => `${profileId}/${f.name}`).sort()).toEqual([...held].sort());
    expect((await bucket.remove(held)).error).toBeNull();
  });

  it("weekly-review: each review is written under its user, from that user's week only", async () => {
    vi.stubEnv("COACH_ENABLED", "1");
    const weekStart = weekStartOf(new Date(), "UTC");
    for (const [user, kcal] of [[a, A_KCAL], [b, B_KCAL]] as const) {
      const ref = await db().from("food_refs").select("id, user_foods!inner(user_id)")
        .eq("user_foods.user_id", user.id).limit(1).single();
      expect(ref.error).toBeNull();
      await seedIntake(user.id, String(ref.data?.id), kcal, uncoveredReviewDays(weekStart));
    }
    reviewPrompts.clear();
    const res = await runFiltered(reviewJob);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ errors: 0 });
    await assertEveryWriteScoped();
    const [pA, pB] = [reviewPrompts.get(a.id) ?? "", reviewPrompts.get(b.id) ?? ""];
    expect(pB).toContain(String(B_KCAL));
    expect(pA).toContain(String(A_KCAL));
    expect(pA).not.toContain(String(B_KCAL));
    expect(pB).not.toContain(String(A_KCAL));
    expect(pA.split(`"amount":${A_KCAL}`).length - 1).toBeGreaterThanOrEqual(7);
    expect(pB.split(`"amount":${B_KCAL}`).length - 1).toBeGreaterThanOrEqual(7);
    for (const user of [a, b]) {
      const weekly = (await rowsOf("coach_threads", user.id, "id, kind")).filter((t) => t.kind === "weekly_review");
      expect(weekly).toHaveLength(1);
      const messages = await db().from("coach_messages").select("user_id").eq("thread_id", weekly[0].id);
      expect(messages.error).toBeNull();
      expect(messages.data).toEqual([{ user_id: user.id }]);
    }
  });

  it("facet warm: each user's own Eats food is read and locked under that user only", async () => {
    expect((await runFiltered(facetWarmJob)).status).toBe(200);
    await assertEveryWriteScoped();
    const lock = { job: "facet-warm", status: expect.stringMatching(/^(?:ok|error)$/) };
    expect(await rowsOf("job_runs", a.id, "job, status")).toContainEqual(lock);
    expect(await rowsOf("job_runs", b.id, "job, status")).toContainEqual(lock);
  });

  it("spend-sweep: each expired hold is reconciled and charged under its own owner only (canary)", async () => {
    const day = "2041-03-03";
    const hold = async (owner: string, amount_usd: number) =>
      (await mustInsert<{ id: string }>("ai_spend_reservations", {
        user_id: owner, day, amount_usd, expires_at: "2020-01-01T00:00:00Z",
      })).id;
    for (const owner of [a.id, b.id]) {
      await db().from("ai_spend_user_days").delete().eq("user_id", owner).eq("day", day);
      await mustInsert("ai_spend_user_days", { user_id: owner, day, spent_usd: 0 });
    }
    runSql(`insert into public.ai_spend_global_days (day, shard, spent_usd)
      select '${day}', g, 0 from generate_series(0, 15) g on conflict do nothing`);
    const [holdA, holdB] = [await hold(a.id, 0.42), await hold(b.id, 0.17)];
    expect((await spendSweepJob(cron())).status).toBe(200);
    const spent = async (owner: string) => Number((await db().from("ai_spend_user_days")
      .select("spent_usd").eq("user_id", owner).eq("day", day).single()).data?.spent_usd);
    expect(await spent(a.id)).toBeCloseTo(0.42, 6);
    expect(await spent(b.id)).toBeCloseTo(0.17, 6);
    const settled = await db().from("ai_spend_reservations").select("id, user_id, settled_by").in("id", [holdA, holdB]);
    expect(new Map((settled.data ?? []).map((r) => [r.id, [r.user_id, r.settled_by]])))
      .toEqual(new Map([[holdA, [a.id, "reconcile"]], [holdB, [b.id, "reconcile"]]]));
    runSql(`delete from public.ai_spend_reservations where day = '${day}';
      delete from public.ai_spend_user_days where day = '${day}';
      delete from public.ai_spend_global_days where day = '${day}'`);
  });
});
