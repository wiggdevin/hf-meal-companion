/** [needs branch] — spec §9's integration cases. Skipped when SUPABASE_TEST_URL is unset. */
import { createHash, randomBytes } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { openOauth, sealOauth } from "@/lib/server/crypto";
import { mergedDays } from "@/lib/server/health-daily";
import { applyIngest } from "@/lib/server/health-ingest";
import { resolveSourceByToken } from "@/lib/server/health-tokens";
import { adminClient, createTestUsers, HAS_BRANCH, resetUser } from "../helpers/supabase";
import { seedHealthSource } from "./_migrations_harness";

const KEY = randomBytes(32).toString("base64");
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

describe.skipIf(!HAS_BRANCH)("Phase 5 against a branch", () => {
  const admin = HAS_BRANCH ? adminClient() : (null as never);
  let userA = "", userB = "", sourceA = "", rawToken = "";
  let asUserA: SupabaseClient, asUserB: SupabaseClient;
  const src = () => ({ id: sourceA, userId: userA, kind: "apple_health_shortcut" });
  const sample = (value = 812, vendor_updated_at = "2026-09-15T18:05:00Z") => ({ type: "step_count", value, unit: "count",
    start_time: "2026-09-15T17:00:00Z", end_time: "2026-09-15T18:00:00Z", vendor_sample_id: "s-1", vendor_updated_at });
  const body = (over: Record<string, unknown> = {}) =>
    ({ source_kind: "apple_health_shortcut", sent_at: new Date().toISOString(), tz: "America/New_York", samples: [sample()], ...over });
  const ingest = (over: Record<string, unknown> = {}) => applyIngest(admin, src(), body(over));
  const samplesOfA = (cols = "id, value") => admin.from("health_samples").select(cols).eq("user_id", userA);
  const patchSrc = (patch: Record<string, unknown>) => admin.from("health_sources").update(patch).eq("id", sourceA);
  beforeEach(() => vi.stubEnv("HEALTH_TOKEN_KEY", KEY));
  beforeAll(async () => {
    const u = await createTestUsers();
    userA = u.a.userId; userB = u.b.userId; asUserA = u.a.client; asUserB = u.b.client;
    await Promise.all([resetUser(userA), resetUser(userB)]);
    ({ id: sourceA, token: rawToken } = await seedHealthSource(admin, userA, "apple_health_shortcut", "Shortcut"));
  });

  it("applies once, dedupes repeats, takes newer corrections, skips stale ones (AC 1-2)", async () => {
    const payload = body();
    expect(await applyIngest(admin, src(), payload)).toMatchObject({ status: "applied", accepted: 1, updated: 0 });
    const before = (await samplesOfA()).data;
    expect([await applyIngest(admin, src(), payload), (await samplesOfA()).data])
      .toMatchObject([{ status: "duplicate", accepted: 0 }, before]);
    await ingest({ samples: [sample(900, "2026-09-15T19:00:00Z")] });
    const valRow = (await samplesOfA("value").eq("vendor_sample_id", "s-1").single()).data as unknown as { value: number };
    expect(Number(valRow.value)).toBe(900);
    expect(await ingest({ samples: [sample(111, "2026-09-15T17:30:00Z")] })).toMatchObject({ accepted: 0, updated: 0, skipped: 1 });
  });

  it("stores a zero over an hourly total, so an emptied hour stops counting", async () => {
    const { id } = await seedHealthSource(admin, userA, "apple_healthkit", "iPhone");
    const hour = (value: number, vendor_updated_at: string) => applyIngest(admin, { id, userId: userA, kind: "apple_healthkit" },
      { source_kind: "apple_healthkit", sent_at: new Date().toISOString(), tz: "UTC", samples: [{ ...sample(value, vendor_updated_at),
        start_time: "2026-09-20T17:00:00Z", end_time: "2026-09-20T18:00:00Z", vendor_sample_id: "hourly:step_count:1789923600" }] });
    const steps = async () => (await mergedDays(admin, userA, "2026-09-20", "2026-09-20"))[0].steps;
    await hour(700, "2026-09-20T18:05:00Z");
    expect(await steps()).toBe(700);
    expect(await hour(0, "2026-09-20T19:05:00Z")).toMatchObject({ status: "applied", updated: 1, rejected: [] });
    expect(await steps()).toBe(null);
    await admin.from("health_samples").delete().eq("source_id", id);
  });

  it("409s stale payloads (AC 3), enforces revocation (AC 4), and leaves re-pulls unchanged (AC 7)", async () => {
    const count = (await samplesOfA("id")).data!.length;
    await expect(ingest({ sent_at: new Date(Date.now() - 1_800_000).toISOString() })).rejects.toMatchObject({ status: 409 });
    expect((await samplesOfA("id")).data!.length).toBe(count);
    expect(await resolveSourceByToken(admin, rawToken)).toMatchObject({ userId: userA });
    await patchSrc({ revoked_at: new Date().toISOString() });
    expect(await resolveSourceByToken(admin, rawToken)).toBeNull();
    await patchSrc({ revoked_at: null });
    const hash = async () => sha(JSON.stringify((await samplesOfA("dedupe_key, value, unit, end_time").order("dedupe_key")).data));
    const before = await hash();
    await ingest();
    expect(await hash()).toBe(before);
  });

  it("isolates user B and scopes health_sources(kind) embed under RLS (AC 10)", async () => {
    expect((await mergedDays(admin, userB, "2026-09-15", "2026-09-15"))[0].steps).toBeNull();
    expect((await admin.rpc("health_ingest_apply", { p_user_id: userB, p_source_id: sourceA, p_event_id: null, p_samples: [] }))
      .error?.message).toMatch(/forbidden/);
    const [mine, theirs] = await Promise.all([asUserA, asUserB].map((c) => c.from("health_sources").select("id, kind")));
    expect([mine.error, (mine.data ?? []).filter((r) => r.id === sourceA).map((r) => r.kind)])
      .toEqual([null, ["apple_health_shortcut"]]);
    expect([theirs.error, (theirs.data ?? []).map((r) => r.id).includes(sourceA)]).toEqual([null, false]);
    const seeded = await admin.from("health_samples").insert({ user_id: userA, source_id: sourceA, type: "step_count", value: 421,
      unit: "count", start_time: "2026-09-17T17:00:00Z", end_time: "2026-09-17T18:00:00Z", tz: "America/New_York",
      vendor_sample_id: "rls-kind-1" });
    expect(seeded.error).toBeNull();
    const day = (await mergedDays(asUserA, userA, "2026-09-17", "2026-09-17"))[0];
    expect([day.provenance.step_count?.kind, Date.parse(day.provenance.step_count!.end)])
      .toEqual(["apple_health_shortcut", Date.parse("2026-09-17T18:00:00Z")]);
  });

  it("round-trips sealed Oura tokens (AC 9) and rejects unknown/replayed/expired oauth_states", async () => {
    const tokens = { access_token: "access-token-plaintext-aaaa", refresh_token: "refresh-token-plaintext-bbbb",
      expires_at: "2026-09-16T00:00:00Z", scope: "daily personal" };
    await patchSrc({ oauth: sealOauth(tokens) });
    const stored = String((await admin.from("health_sources").select("oauth").eq("id", sourceA).single()).data!.oauth);
    expect([stored.includes("refresh-token-plaintext-bbbb"), openOauth(stored)]).toEqual([false, tokens]);
    await patchSrc({ oauth: null });
    const [now, expired] = [new Date().toISOString(), sha("expired")];
    await admin.from("oauth_states").insert({ state_hash: `\\x${expired}`, provider: "oura",
      user_id: userA, expires_at: new Date(Date.now() - 60_000).toISOString() });
    for (const h of [`\\x${sha("unknown")}`, `\\x${expired}`]) {
      expect((await admin.from("oauth_states").update({ consumed_at: now })
        .eq("state_hash", h).is("consumed_at", null).gt("expires_at", now).select("user_id").maybeSingle()).data).toBeNull();
    }
  });
});
