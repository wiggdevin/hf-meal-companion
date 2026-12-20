/** proposeDraft concurrency: preflight claim/cap overlap + cap/rules ordering, and parallel grounding with failure isolation. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DuplicateRequest, proposeDraft } from "@/lib/server/capture";

const REQ = { method: "text" as const, localDate: "2026-09-17", tz: "America/Denver", slot: "meal-1", text: "an egg" };
const LABELS = ["eggs", "bacon", "avocado", "rice", "spinach"];
const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));
const never = () => new Promise<never>(() => {});

function overlapMeter() {
  let live = 0; let peak = 0;
  return {
    peak: () => peak,
    async run<T>(work: () => Promise<T>): Promise<T> {
      live += 1; peak = Math.max(peak, live);
      try { return await work(); } finally { live -= 1; }
    },
  };
}
type Meter = ReturnType<typeof overlapMeter>;
type Opts = { duplicate?: boolean; used?: number; stallCaps?: boolean; failCaps?: boolean; failProfile?: boolean };

function makeChain(table: string, hooks: {
  maybeSingle?: () => Promise<unknown>; metered?: () => Promise<unknown>; onInsert?: (row: unknown) => void;
}) {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "gte", "order", "limit", "in", "range", "eq", "update", "delete", "match"]) {
    chain[m] = vi.fn(() => chain);
  }
  if (hooks.metered && table === "catalog_portions") chain.eq = vi.fn(hooks.metered);
  if (hooks.metered && table === "catalog_ingredients") chain.range = vi.fn(hooks.metered);
  chain.maybeSingle = vi.fn(hooks.maybeSingle ?? (async () => ({ data: null, error: null })));
  chain.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
  chain.insert = vi.fn(async (row: unknown) => { hooks.onInsert?.(row); return { error: null }; });
  return chain;
}

const preflight = (opts: Opts = {}) => {
  const log: string[] = [];
  const inserts: { table: string; row: unknown }[] = [];
  const timed = async <T>(name: string, v: T) => { log.push(`${name}:start`); await tick(); log.push(`${name}:end`); return v; };
  const rpc = vi.fn(async (name: string) => {
    if (name === "ai_calls_today") {
      if (opts.stallCaps) { log.push("caps:start"); return never(); }
      if (opts.failCaps) { log.push("caps:start"); await tick(); return { data: null, error: { message: "cap read down" } }; }
      return timed("caps", { data: opts.used ?? 0, error: null });
    }
    if (name === "capture_attempt_claim") {
      return timed("duplicate", { data: [{ claimed: !opts.duplicate, state: "pending", draft: null }], error: null });
    }
    return { data: name === "get_or_create_food_ref" ? "ref-70" : null, error: null };
  });
  const from = vi.fn((table: string) => makeChain(table, {
    maybeSingle: table === "constraint_profiles"
      ? () => timed("profile", opts.failProfile ? { data: null, error: { message: "rules down" } } : { data: null, error: null })
      : undefined,
    onInsert: (row) => inserts.push({ table, row }),
  }));
  const deps = {
    runCapture: vi.fn(async () => {
      log.push("model:start"); await tick(); log.push("model:end");
      return { items: [{ label: "egg", grams: 50, qty: 1, unit: "whole", confidence: 0.9 }], notes: [] };
    }) as never,
    searchFoods: vi.fn(async () => ({ hits: [], queryClass: "generic", autoResolve: null, catalogVersion: "v1" })) as never,
  };
  return { log, db: { client: { rpc, from } as never, inserts }, deps };
};

const ground = (meter: Meter, opts: { capture?: unknown; failMatch?: string } = {}) => {
  const mkClient = () => ({
    rpc: vi.fn(async (name: string) => name === "ai_calls_today" ? { data: 0, error: null }
      : name === "get_or_create_food_ref" ? meter.run(async () => { await tick(1); return { data: "ref-70", error: null }; })
        : { data: null, error: null }),
    from: vi.fn((table: string) => makeChain(table, {
      metered: () => meter.run(async () => { await tick(1); return { data: [], error: null }; }),
    })),
  }) as never;
  return proposeDraft(mkClient(), mkClient(), "u1", { ...REQ, tz: "America/New_York", text: "a plate" }, {
    runCapture: (opts.capture ?? vi.fn(async () => ({
      items: LABELS.map((label, i) => ({ label, grams: 50 + i, qty: 1, unit: "whole", confidence: 0.8 })), notes: [],
    }))) as never,
    searchFoods: vi.fn(async (_c: unknown, args: { q: string }) => {
      if (opts.failMatch && args.q.includes(opts.failMatch)) throw new Error("catalog_search: statement timeout");
      return meter.run(async () => {
        await tick(1);
        return {
          hits: [{ catalogFoodId: 7, revisionId: 70, description: args.q, brand: null, source: "fdc_sr_legacy",
            qualityClass: "analytical", qualityFlags: [], prepState: null, score: 0.9, prefStatus: null,
            policyCategories: [], policy: { verdict: "allowed" } }],
          queryClass: "generic", autoResolve: null, catalogVersion: "v1",
        };
      });
    }) as never,
  });
};
const at = (log: string[], e: string) => log.indexOf(e);
const blockedRows = (inserts: { table: string }[]) => inserts.filter((i) => i.table === "ai_calls");

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("CAPTURE_METHODS", "text,voice,label,photo");
  vi.stubEnv("CAPTURE_DAILY_SOFT_CAP", "3");
  vi.stubEnv("CAPTURE_DAILY_HARD_CAP", "5");
});

describe("proposeDraft preflight and daily hard cap", () => {
  it("overlaps duplicate probe and cap read, then reads rules before calling the model", async () => {
    const { log, db, deps } = preflight();
    await proposeDraft(db.client, db.client, "u1", REQ, deps);
    const firstEnd = Math.min(at(log, "duplicate:end"), at(log, "caps:end"));
    expect(at(log, "duplicate:start")).toBeLessThan(firstEnd);
    expect(at(log, "caps:start")).toBeLessThan(firstEnd);
    expect(at(log, "duplicate:end")).toBeLessThan(at(log, "profile:start"));
    expect(at(log, "caps:end")).toBeLessThan(at(log, "profile:start"));
    expect(at(log, "profile:end")).toBeLessThan(at(log, "model:start"));
  });
  it("stops on a failed food-rules read before the paid model call", async () => {
    const { db, deps } = preflight({ failProfile: true });
    await expect(proposeDraft(db.client, db.client, "u1", REQ, deps)).rejects.toMatchObject({ code: "policy_failed" });
    expect(deps.runCapture).not.toHaveBeenCalled();
  });
  it.each([
    ["stalled cap read", { duplicate: true, stallCaps: true }, false],
    ["hard cap reached", { duplicate: true, used: 999 }, true],
    ["failed cap read", { duplicate: true, failCaps: true }, false],
  ])("answers a duplicate first (%s) with no blocked row or model call", async (_l, opts, checkEmpty) => {
    const { db, deps } = preflight(opts);
    const err = await proposeDraft(db.client, db.client, "u1", REQ, deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DuplicateRequest);
    if ("failCaps" in opts && opts.failCaps) expect((err as { status?: number }).status).toBe(409);
    expect(checkEmpty ? db.inserts : blockedRows(db.inserts)).toEqual([]);
    expect(deps.runCapture).not.toHaveBeenCalled();
  });
  it("handles a failed cap read at once and throws it only after the probe clears", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { log, db, deps } = preflight({ failCaps: true });
      await expect(proposeDraft(db.client, db.client, "u1", REQ, deps))
        .rejects.toMatchObject({ status: 503, code: "provider_unavailable" });
      await tick(); await tick();
      expect(unhandled).not.toHaveBeenCalled();
      expect(at(log, "duplicate:end")).toBeGreaterThan(-1);
      expect(deps.runCapture).not.toHaveBeenCalled();
      expect(at(log, "profile:start")).toBe(-1);
    } finally { process.off("unhandledRejection", unhandled); }
  });
  it("lets slot 4 through, refuses at 5 with one blocked row, and honors cap 0 kill switch", async () => {
    const ok = preflight({ used: 4 });
    await proposeDraft(ok.db.client, ok.db.client, "u1", REQ, ok.deps);
    expect(ok.deps.runCapture).toHaveBeenCalledOnce();
    const capped = preflight({ used: 5 });
    await expect(proposeDraft(capped.db.client, capped.db.client, "u1", REQ, capped.deps))
      .rejects.toMatchObject({ code: "spend_cap" });
    expect(blockedRows(capped.db.inserts)).toHaveLength(1);
    expect(capped.deps.runCapture).not.toHaveBeenCalled();
    expect(at(capped.log, "profile:start")).toBe(-1);
    vi.stubEnv("CAPTURE_DAILY_HARD_CAP", "0");
    const off = preflight({ used: 0 });
    await expect(proposeDraft(off.db.client, off.db.client, "u1", REQ, off.deps)).rejects.toMatchObject({ code: "spend_cap" });
    expect(off.deps.runCapture).not.toHaveBeenCalled();
  });
});

describe("grounding concurrency and failure isolation", () => {
  it("overlaps >=4 calls, preserves order, and reports numeric timings", async () => {
    const meter = overlapMeter();
    const draft = await ground(meter);
    expect(meter.peak()).toBeGreaterThanOrEqual(4);
    expect(draft.items.map((i) => i.label)).toEqual(LABELS);
    expect(draft.items.map((i) => i.seq)).toEqual([0, 1, 2, 3, 4]);
    expect(draft.timings?.model).toBeGreaterThanOrEqual(0);
    expect(draft.timings?.ground).toBeGreaterThanOrEqual(0);
  });
  it("runs an item's portions and ingredients together", async () => {
    const meter = overlapMeter();
    const capture = vi.fn(async () => ({ items: [{ label: "eggs", grams: 100, qty: 2, unit: "whole", confidence: 0.8 }], notes: [] }));
    await ground(meter, { capture });
    expect(meter.peak()).toBeGreaterThanOrEqual(2);
  });
  it("isolates a failed item as unverified/ungrounded and logs the error", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const draft = await ground(overlapMeter(), { failMatch: "avocado" });
    expect(draft.items.map((i) => i.label)).toEqual(LABELS);
    expect(draft.items.filter((i) => i.alternatives.length > 0)).toHaveLength(4);
    expect(draft.items.find((i) => i.label === "avocado")).toMatchObject({
      foodRefId: null, catalogFoodRevisionId: null, autoResolved: false,
      alternatives: [], policy: { verdict: "unverified" }, grams: 52,
    });
    expect(errors.mock.calls.flat().join(" ")).toMatch(/grounding/i);
    errors.mockRestore();
  });
});
