/** Server dietary-profiles tests: rev CAS merge, deterministic legacy reads, and policy-profile read. */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  legacyBackedProfileIds, mergeAccountProfileInstance, readAccountProfileInstances, readStoredProfileInstances,
} from "@/lib/server/dietary-profiles";
import { readPolicyProfile } from "@/lib/server/policy-profile";
import { rpcErr, rpcOk } from "./_helpers";

type Result = { data: unknown; error: { code?: string } | null };

function dbClient(tables: Record<string, Result>) {
  return { from: (t: string) => {
    const res = tables[t] ?? rpcOk(null);
    const chain: Record<string, unknown> = {};
    return Object.assign(chain, {
      select: () => chain, eq: () => chain, maybeSingle: async () => res,
      then: (fn: (v: Result) => unknown) => Promise.resolve(res).then(fn),
    });
  } } as never;
}

function scripted(reads: Result[], writes: Result[]) {
  const calls: { op: string; row?: unknown; filters: [string, unknown][] }[] = [];
  const client = { from: () => {
    const call = { op: "select", row: undefined as unknown, filters: [] as [string, unknown][] };
    calls.push(call);
    const chain: Record<string, unknown> = {};
    return Object.assign(chain, {
      select: () => chain, eq: (c: string, v: unknown) => { call.filters.push([c, v]); return chain; },
      insert: (r: unknown) => { call.op = "insert"; call.row = r; return chain; },
      update: (r: unknown) => { call.op = "update"; call.row = r; return chain; },
      maybeSingle: async () => (call.op === "select" ? reads : writes).shift() ?? rpcOk(null),
    });
  } };
  return { client: client as never, calls };
}

const pRow = (id: string, rules: unknown[], extra: Record<string, unknown> = {}) => ({
  profile_id: id, source: "user_stated", confirmed_at: "2026-09-24T00:00:00.000Z", rules, options: {}, notes: null, ...extra,
});
const pregRow = (rev: number, facets: string[]) =>
  pRow("pregnancy", facets.map((facet) => ({ facet, confirmation: "confirmed" })), { rev });
const input = { profileId: "pregnancy", source: "user_stated" as const,
  confirmedAt: "2026-09-25T00:00:00.000Z", rules: [], options: {} };
const legacy = (changedAt: string | null) => ({
  user_settings: rpcOk({ diet_prefs: { flags: ["halal"] }, changed_at: changedAt, onboarded_at: null }),
  user_dietary_profiles: rpcOk([]),
});

afterEach(() => vi.useRealTimers());
describe("mergeAccountProfileInstance (rev CAS)", () => {
  it("inserts rev 1, updates on matching rev, retries lost/23505 races, and 409s when exhausted", async () => {
    const a = scripted([rpcOk(null)], [rpcOk(pregRow(1, []))]);
    const buildA = vi.fn((s: unknown) => { void s; return input; });
    await mergeAccountProfileInstance(a.client, "u1", "pregnancy", buildA);
    expect([buildA.mock.calls[0][0], a.calls.map((c) => c.op), a.calls[1].row])
      .toEqual([null, ["select", "insert"], expect.objectContaining({ user_id: "u1", profile_id: "pregnancy", rev: 1 })]);
    const b = scripted([rpcOk(pregRow(3, ["alcohol"]))], [rpcOk(pregRow(4, ["alcohol"]))]);
    await mergeAccountProfileInstance(b.client, "u1", "pregnancy", () => input);
    expect([b.calls[1].op, b.calls[1].row, b.calls[1].filters]).toEqual(["update", expect.objectContaining({ rev: 4 }),
      expect.arrayContaining([["user_id", "u1"], ["profile_id", "pregnancy"], ["rev", 3]])]);
    const raced = scripted([rpcOk(pregRow(3, ["alcohol"])), rpcOk(pregRow(4, ["alcohol", "unpasteurized"]))],
      [rpcOk(null), rpcOk(pregRow(5, []))]);
    const buildR = vi.fn((s: unknown) => { void s; return input; });
    await mergeAccountProfileInstance(raced.client, "u1", "pregnancy", buildR);
    expect(buildR).toHaveBeenCalledTimes(2);
    expect(buildR.mock.calls[1][0]).toMatchObject({ rules: [{ facet: "alcohol" }, { facet: "unpasteurized" }] });
    const dup = scripted([rpcOk(null), rpcOk(pregRow(1, ["alcohol"]))], [rpcErr("23505"), rpcOk(pregRow(2, []))]);
    await mergeAccountProfileInstance(dup.client, "u1", "pregnancy", () => input);
    expect(dup.calls.map((c) => c.op)).toEqual(["select", "insert", "select", "update"]);
    const doomed = scripted([0, 1, 2].map(() => rpcOk(pregRow(3, []))), [0, 1, 2].map(() => rpcOk(null)));
    await expect(mergeAccountProfileInstance(doomed.client, "u1", "pregnancy", () => input)).rejects.toMatchObject({ status: 409 });
  });
});

describe("dietary profile reads and policy profile", () => {
  const ASOF = new Date("2026-09-25T00:00:00.000Z");

  it("dates legacy instances deterministically, exposes legacy ids, and throws on corrupt rules", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-09-25T10:00:00.000Z"));
    const first = await readAccountProfileInstances(dbClient(legacy("2026-09-01T00:00:00.000Z")), "u1");
    vi.setSystemTime(new Date("2026-09-25T11:00:00.000Z"));
    const second = await readAccountProfileInstances(dbClient(legacy("2026-09-01T00:00:00.000Z")), "u1");
    expect([first[0].confirmedAt, second]).toEqual(["2026-09-01T00:00:00.000Z", first]);
    expect((await readAccountProfileInstances(dbClient(legacy(null)), "u1"))[0].confirmedAt).toBe("1970-01-01T00:00:00.000Z");
    expect([...await legacyBackedProfileIds(dbClient(legacy(null)), "u1")]).toEqual(["halal"]);

    const bad = [pRow("halal", "not-an-array" as unknown as unknown[])];
    await expect(readStoredProfileInstances(dbClient({ user_dietary_profiles: rpcOk(bad) }), "u1")).rejects.toThrow();
  });
  it("reads the agent choices with the diet flags, and never lets a damaged one fail the read", async () => {
    const read = async (agent: object) => (await readPolicyProfile(dbClient({ user_dietary_profiles: rpcOk([]),
      user_settings: rpcOk({ diet_prefs: { flags: [], ...agent } }) }), "u1", ASOF)).agent;
    expect([await read({ agentStyle: "teacher", agentFocus: ["cook"] }), await read({ agentStyle: 7, agentFocus: { a: 1 } })])
      .toEqual([{ agentStyle: "teacher", agentFocus: ["cook"] }, { agentStyle: "calm", agentFocus: [] }]);
  });
  it("keeps confirmed rules, arms pregnancy tuna check, and throws on 42P01/57014 read errors", async () => {
    const item = (facet: string, confirmation: string) => ({
      id: `halal:${facet}`, profileId: "halal", facet, strength: "never", hardBasis: "religious",
      evidenceStrength: null, confirmation, expiresAt: null,
    });
    const halal = await readPolicyProfile(dbClient({ user_dietary_profiles: rpcOk([
      pRow("halal", [item("pork", "confirmed"), item("alcohol", "unconfirmed")]),
    ]) }), "u1", ASOF);
    expect([halal.profile.profileRules.items.map((r) => r.facet), halal.profile.profileRules.asOf]).toEqual([["pork"], ASOF]);
    const { profile } = await readPolicyProfile(dbClient({ user_dietary_profiles: rpcOk([pRow("pregnancy", [])]) }), "u1", ASOF);
    const { evaluatePolicy } = await import("@/lib/policy/constraints");
    const verdict = evaluatePolicy(profile, { foodRefId: null, allergenTags: null, category: null,
      onEatsList: false, onAvoidList: false, foodName: "Canned tuna", ingredientsText: "tuna, water" });
    expect([profile.profileIds, profile.conditions, verdict.allergens?.some((f) => f.allergen === "tuna_mercury")])
      .toEqual([["pregnancy"], [], true]);
    for (const code of ["42P01", "57014"]) {
      await expect(readPolicyProfile(dbClient({ user_dietary_profiles: rpcErr(code) }), "u1", ASOF))
        .rejects.toThrow(/dietary profiles/);
    }
  });
});
