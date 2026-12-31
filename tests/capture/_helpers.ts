import { vi } from "vitest";
import { withSpendRpc } from "@/tests/ai/spend-admin";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";
import { syntheticPng } from "@/tests/helpers/synthetic-images";
import { NUTRIENT_CODES } from "@/lib/nutrients/codes";

export const BASE_REQ = {
  method: "text" as const, localDate: "2026-09-11", tz: "America/New_York", slot: "meal-1", text: "two eggs",
};
export const BASE_INPUT = { text: "two eggs", slot: "meal-1", localDate: "2026-09-11" };
export const BASE_ITEMS = { items: [{ label: "eggs", grams: 100, qty: 2, unit: "whole", confidence: 0.9 }], notes: [] };
export const BASE_HIT = {
  catalogFoodId: 7, revisionId: 70, description: "Egg, whole, raw", brand: null, source: "fdc_sr_legacy",
  qualityClass: "analytical", qualityFlags: [], prepState: null, score: 0.9, prefStatus: "eats",
  policyCategories: [], policy: { verdict: "allowed" },
};
export const BASE_RULES = { user_id: "u1", ...TEST_PROFILE };
export const BASE_IMAGE = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" };
const DEFAULT_MEDIA = { path: "unused", user_id: "u1", deleted_at: null as string | null };
export const uId = (n: number) => `${n}`.repeat(8) + `-${`${n}`.repeat(4)}-4${`${n}`.repeat(3)}-8${`${n}`.repeat(3)}-` + `${n}`.repeat(12);

export const nullPer100g = (over: Record<string, number | null> = {}): Record<string, number | null> =>
  ({ ...Object.fromEntries(NUTRIENT_CODES.map((c) => [c, null])), ...over });
export const UNREADABLE_LABEL = { labelReadable: false, name: "none", servingGrams: 0, per100g: nullPer100g() };
export const attestOpenRouter = () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("OPENROUTER_ATTESTED", "1");
};
export const geminiReply = (reply: unknown = { items: [], notes: [] }) =>
  vi.fn(async (_model: string) => ({ text: JSON.stringify(reply), inputTokens: 1, outputTokens: 1 }));
export const sizedPng = (w: number, h: number) => {
  const b = syntheticPng();
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};
export const pngHeaderOnly = (w: number, h: number) => {
  const b = new Uint8Array(24);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 0);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};
export function wavBytes(seconds = 2): Uint8Array {
  const byteRate = 16_000; const bytes = new Uint8Array(60); const view = new DataView(bytes.buffer);
  const put = (at: number, t: string) => [...t].forEach((ch, i) => { bytes[at + i] = ch.charCodeAt(0); });
  put(0, "RIFF"); put(8, "WAVE"); put(12, "fmt "); put(36, "data");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, byteRate / 2, true); view.setUint32(28, byteRate, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, Math.round(seconds * byteRate), true);
  return bytes;
}
const settled = (value: unknown) => {
  const q: Record<string, unknown> = { then: (r: (v: unknown) => unknown, j?: (e: unknown) => unknown) =>
    Promise.resolve(value).then(r, j) };
  q.order = () => q; q.range = () => q; return q;
};

export type ProposeDbOpts = {
  today?: number; todayError?: boolean; claim?: { claimed: boolean; state: string; draft: unknown } | "error";
  portions?: unknown[]; portionRows?: unknown[]; portionsError?: boolean;
  mediaObject?: typeof DEFAULT_MEDIA | null; mediaObjectError?: boolean;
  constraints?: Record<string, unknown> | null; constraintReads?: readonly (Record<string, unknown> | null | "error")[];
  timeZone?: string | null; evidenceRows?: unknown[]; checkRows?: unknown[]; ingredientRows?: unknown[]; ledger?: boolean;
  /** user_dietary_profiles; "error" is a failed read. */
  dietProfiles?: unknown[] | "error";
  /** user_settings.diet_prefs, with the diet choices from the setup in `flags`. */
  dietPrefs?: unknown;
  /** account_rules_clock; "error" is a failed read. */
  rulesRev?: number | "error";
  evidenceRev?: number;
};

export function makeProposeDb(opts: ProposeDbOpts = {}) {
  const reads = opts.constraintReads ? [...opts.constraintReads] : null;
  const inserts: Record<string, unknown>[] = [];
  const attempts: { op: string; row?: Record<string, unknown>; match: Record<string, unknown> }[] = [];
  const ledgerMap = new Map<string, { claimId: unknown; state: string; draft: unknown }>();
  const probes: { purpose?: unknown }[] = [];
  const rpc = vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === "ai_calls_today") {
      return opts.todayError ? { data: null, error: { message: "boom" } } : { data: opts.today ?? 0, error: null };
    }
    if (name !== "capture_attempt_claim") return { data: name === "get_or_create_food_ref" ? "ref-70" : null, error: null };
    if (opts.ledger) {
      probes.push({ purpose: args.p_purpose });
      const key = `${args.p_purpose}|${args.p_input_hash}`;
      const held = ledgerMap.get(key);
      if (held) return { data: [{ claimed: false, state: held.state, draft: held.draft }], error: null };
      ledgerMap.set(key, { claimId: args.p_claim_id, state: "pending", draft: null });
      return { data: [{ claimed: true, state: "pending", draft: null }], error: null };
    }
    return opts.claim === "error" ? { data: null, error: { message: "claim down" } }
      : { data: [opts.claim ?? { claimed: true, state: "pending", draft: null }], error: null };
  });
  const from = vi.fn((table: string) => {
    const c: Record<string, unknown> = {};
    const self = () => c;
    for (const m of ["select", "neq", "gte", "order", "limit"]) c[m] = vi.fn(self);
    c.range = vi.fn(() => settled({ data: [], error: null }));
    c.eq = table === "catalog_portions" && opts.portionsError ? vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } })
      : table === "catalog_portions" && opts.portionRows ? vi.fn().mockResolvedValue({ data: opts.portionRows, error: null })
      : table === "user_dietary_profiles" && opts.dietProfiles ? vi.fn(() => settled(opts.dietProfiles === "error"
        ? { data: null, error: { message: "diet rules down" } } : { data: opts.dietProfiles, error: null }))
      : table === "catalog_ingredients" && opts.ingredientRows ? vi.fn(() => settled({ data: opts.ingredientRows, error: null }))
      : vi.fn(self);
    c.in = table === "ai_calls" ? vi.fn(self) : vi.fn(() => settled({
      data: table === "food_allergen_evidence" ? (opts.evidenceRows ?? [])
        : table === "user_allergen_checks" ? (opts.checkRows ?? []) : (opts.portions ?? []), error: null }));
    c.maybeSingle = vi.fn(async () => {
      if (table === "constraint_profiles") {
        if (!reads) return { data: opts.constraints ?? null, error: null };
        const next = reads.length > 1 ? reads.shift() : reads[0];
        return next === "error" ? { data: null, error: { message: "rules down" } } : { data: next ?? null, error: null };
      }
      if (table === "media_objects") {
        return opts.mediaObjectError ? { data: null, error: { message: "boom" } }
          : { data: opts.mediaObject === undefined ? DEFAULT_MEDIA : opts.mediaObject, error: null };
      }
      if (table === "account_rules_clock") {
        return opts.rulesRev === "error" ? { data: null, error: { message: "clock down" } } : { data: { rules_rev: opts.rulesRev ?? 1 }, error: null };
      }
      if (table === "evidence_clock") return { data: { evidence_rev: opts.evidenceRev ?? 1 }, error: null };
      return table === "user_settings" ? { data: opts.timeZone || opts.dietPrefs ? { time_zone: opts.timeZone, diet_prefs: opts.dietPrefs } : null, error: null }
        : { data: null, error: null };
    });
    c.insert = vi.fn(async (row: Record<string, unknown>) => {
      if (!opts.ledger || table === "ai_calls") inserts.push(row); return { error: null };
    });
    let pending: { op: string; row?: Record<string, unknown> } = { op: "delete" };
    c.update = vi.fn((row: Record<string, unknown>) => { pending = { op: "update", row }; return c; });
    c.delete = vi.fn(() => { pending = { op: "delete" }; return c; });
    c.match = vi.fn(async (m: Record<string, unknown>) => {
      if (table === "capture_attempts") {
        attempts.push({ ...pending, match: m });
        const held = ledgerMap.get(`${m.purpose}|${m.input_hash}`);
        if (opts.ledger && held && (m.claim_id ? held.claimId === m.claim_id : held.state === m.state && (held.draft as { draftId?: unknown } | null)?.draftId === m.draft_id)) {
          if (pending.op === "delete") ledgerMap.delete(`${m.purpose}|${m.input_hash}`);
          else ledgerMap.set(`${m.purpose}|${m.input_hash}`,
            { claimId: m.claim_id, state: String(pending.row?.state), draft: pending.row?.draft });
        }
      }
      return { error: null };
    });
    if (opts.ledger) c.then = (resolve: (v: unknown) => void) => resolve({ data: [], error: null });
    return c;
  });
  return { inserts, attempts, probes, rpc, client: withSpendRpc({ rpc, from }) as never };
}

export function makeAiAdmin(opts: { track?: boolean; openRouterFailures?: number; spentUsd?: number } = {}) {
  const calls: Record<string, unknown>[] = [];
  const from = () => {
    let columns = ""; const eqs: Record<string, unknown> = {}; const ins: Record<string, readonly unknown[]> = {};
    const c: Record<string, unknown> = {};
    c.select = (col = "") => { columns = col; return c; };
    c.eq = (col: string, v: unknown) => { eqs[col] = v; return c; };
    c.neq = (col: string, v: unknown) => { eqs[`!${col}`] = v; return c; };
    c.in = (col: string, v: readonly unknown[]) => { ins[col] = v; return c; };
    for (const m of ["order", "limit"]) c[m] = () => c;
    c.insert = async (row: Record<string, unknown>) => { if (opts.track) calls.push(row); return { error: null }; };
    c.gte = async () => {
      if (opts.track) return { error: null, data: calls.filter((r) => (!eqs.provider || r.provider === eqs.provider)
        && (!eqs.model_id || r.model_id === eqs.model_id) && (!eqs["!status"] || r.status !== eqs["!status"])
        && (!ins.status || ins.status.includes(r.status))).map(() => ({ created_at: new Date().toISOString() })) };
      if (columns === "cost_estimate") return { data: [{ cost_estimate: opts.spentUsd ?? 0 }], error: null };
      const count = eqs.provider === "openrouter" ? (opts.openRouterFailures ?? 0) : 0;
      return { data: Array.from({ length: count }, () => ({ created_at: new Date().toISOString() })), error: null };
    };
    return c;
  };
  return { calls, client: withSpendRpc({ from }, opts.spentUsd === undefined ? undefined : [opts.spentUsd]) as never };
}
