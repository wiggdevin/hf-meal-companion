import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";
import { groundedCoachActionSchema, type CoachAction } from "@/lib/coach/actions";
import { uiBlockSchema, type CaptureDraft } from "@/lib/coach/ui-blocks";
import { deterministicSanity } from "@/lib/log/sanity-deterministic";
import { typicalServingSuggestion } from "@/lib/log/serving-identity";
import { attachDeterministicCoachSanity, attachDeterministicSanity, sanityDraftFromItem,
  startPersistedCoachSanity } from "@/lib/server/coach-sanity";

function clientWrites() {
  const writes: unknown[] = [];
  const client = { from: () => ({ update: (v: unknown) => {
    writes.push(v); return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
  } }) } as unknown as SupabaseClient;
  return { client, writes };
}
const IMPORT_RE = /(?:from\s+|import\s*\(\s*)["'](@\/[^"']+|\.[^"']+)["']/g;
function graphFrom(entry: string): Map<string, string> {
  const seen = new Map<string, string>(), queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop()!; if (seen.has(file)) continue;
    const src = readFileSync(path.join(process.cwd(), file), "utf8"); seen.set(file, src);
    for (const [, spec] of src.matchAll(IMPORT_RE)) {
      const base = spec.startsWith("@/") ? spec.slice(2) : path.join(path.dirname(file), spec);
      const hit = [".ts", ".tsx", "/index.ts"].map((e) => `${base}${e}`).find((c) => existsSync(path.join(process.cwd(), c)));
      if (hit && !seen.has(hit)) queue.push(hit);
    }
  }
  return seen;
}
const food = { name: "Rice", grams: 100, foodRefId: "33333333-3333-4333-8333-333333333333", catalogFoodRevisionId: 77,
  kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3, verdict: "unverified" as const };
const p = (gramWeight: number, isDefault: boolean) => ({ id: 4, description: "1 bowl", gramWeight, isDefault });
const barcode = (kcal: number, portions: ReturnType<typeof p>[]): CaptureDraft => ({
  status: "resolved", gtin14: "00012345678905", cached: false,
  match: { foodRefId: food.foodRefId, catalogFoodId: 7, revisionId: 77, description: "Rice", brand: null,
    source: "fdc_branded", qualityClass: "label", qualityFlags: [], per100g: { energy_kcal: kcal },
    portions, ingredientsText: "rice", allergenTags: [], attribution: null, policy: { verdict: "allowed" } } });
const block = (draft: CaptureDraft) => ({ kind: "log_draft" as const, v: 1 as const, id: "b", source: "barcode" as const,
  localDate: "2026-09-20", draft, policy: { blocked: false }, status: "pending" as const });
const annotate = (draft: CaptureDraft, det = deterministicSanity) =>
  attachDeterministicSanity(draft, { deterministic: det, typical: typicalServingSuggestion });

describe("coach sanity integration", () => {
  it("attaches deterministic warnings, default/first portions, and capture serving suggestions", () => {
    const warn = annotate(barcode(160_000, [p(2, true)]));
    expect("status" in warn).toBe(true);
    if (!("status" in warn)) throw new Error("expected barcode draft");
    expect([warn.match.typicalServing, uiBlockSchema.safeParse(block(warn)).success]).toEqual([{ grams: 2, label: "1 bowl" }, true]);
    expect(warn.match.sanity).toMatchObject({ status: "warn", warnings: [{ level: "implausible" }] });
    const det = vi.fn(deterministicSanity), first = annotate(barcode(130, [p(42, false)]), det);
    if (!("status" in first)) throw new Error("expected barcode draft");
    expect(first.match.typicalServing).toEqual({ grams: 42, label: "1 bowl" });
    expect(det).toHaveBeenCalledWith(expect.objectContaining({ amounts: { gramsPerServing: 42, kcalPerServing: 54.6 } }));
    const photo: CaptureDraft = { draftId: "22222222-2222-4222-8222-222222222222", method: "photo",
      items: [{ seq: 1, label: "Rice crackers", foodRefId: food.foodRefId, catalogFoodRevisionId: 77, grams: 60, qty: 2,
        unit: "cracker", portionId: 4, confidence: 0.9, policy: { verdict: "allowed" }, alternatives: [], autoResolved: true }],
      notes: [], spend: { usedToday: 1, softCap: 20 } };
    const pOut = annotate(photo);
    expect("status" in pOut ? undefined : pOut.items[0].typicalServing).toEqual({ grams: 30, label: "cracker" });
  });

  it("handles portion-less/default-gram barcode checks, replay persistence, and 1-call cap", async () => {
    const signal = new AbortController().signal, noP = annotate(barcode(130, []));
    if (!("status" in noP)) throw new Error("expected barcode draft");
    expect([noP.match.typicalServing, noP.match.sanity]).toEqual([undefined, { status: "pending", warnings: [] }]);
    const c1 = vi.fn().mockResolvedValue({ sanityStatus: "warn",
      warnings: [{ itemId: food.foodRefId, kind: "not_food", level: "not_food", message: "This may not be food or drink." }] });
    await startPersistedCoachSanity(clientWrites().client, "user-1", "message-1", { blocks: [block(noP)] }, signal,
      { check: c1, schedule: (t) => void t() }).settled;
    expect(c1).toHaveBeenCalledWith(expect.objectContaining({ food: expect.objectContaining({ name: "Rice", ingredientsText: "rice" }),
      amounts: { gramsPerServing: null, kcalPerServing: null } }), { signal, userId: "user-1" });
    const c2 = vi.fn().mockResolvedValue({ sanityStatus: "ok", warnings: [] });
    await startPersistedCoachSanity(clientWrites().client, "user-1", "message-1",
      { blocks: [block(annotate(barcode(130, [p(2, true)])))] }, signal, { check: c2 }).settled;
    expect(c2).toHaveBeenCalledWith(expect.objectContaining({ amounts: { gramsPerServing: 2, kcalPerServing: 2.6 } }),
      { signal, userId: "user-1" });
    const { client, writes } = clientWrites(), c3 = vi.fn().mockResolvedValue({ sanityStatus: "unknown", warnings: [] });
    const action: CoachAction = { actionId: "action-1", kind: "log_meal", date: "2026-09-20", slot: "meal-1", items: [food], flagged: [] };
    const run = startPersistedCoachSanity(client, "user-1", "message-1",
      attachDeterministicCoachSanity({ calls: [], actions: [action], blocks: [] }, { deterministic: deterministicSanity }),
      signal, { check: c3 });
    expect(run.actions[0]).toMatchObject({ kind: "log_meal", items: [{ sanity: { status: "pending", warnings: [] } }] });
    await expect(run.settled).resolves.toMatchObject({ actions: [{ items: [{ sanity: { status: "unknown", warnings: [] } }] }] });
    expect(c3).toHaveBeenCalledWith(expect.objectContaining({ food: { name: "Rice" },
      amounts: { gramsPerServing: 100, kcalPerServing: 130 } }), { signal, userId: "user-1" });
    const saved = (writes[0] as { tool_calls: { actions: CoachAction[] } }).tool_calls.actions[0];
    expect([writes.length, saved.kind === "log_meal" && saved.items[0].sanity?.status,
      groundedCoachActionSchema.safeParse(saved).success]).toEqual([1, "unknown", true]);
    const c8 = vi.fn().mockResolvedValue({ sanityStatus: "ok", warnings: [] });
    const eight: CoachAction = { actionId: "action-8", kind: "log_meal", date: "2026-09-20", slot: "meal-1",
      items: Array.from({ length: 8 }, (_, i) => ({ ...food, name: `Food ${i + 1}`,
        foodRefId: `${i + 1}`.padStart(8, "0") + "-3333-4333-8333-333333333333" })), flagged: [] };
    const res8 = (await startPersistedCoachSanity(clientWrites().client, "user-1", "message-1",
      attachDeterministicCoachSanity({ actions: [eight], blocks: [] }, { deterministic: deterministicSanity }),
      signal, { check: c8, schedule: (t) => void t() }).settled).actions?.[0];
    expect([c8.mock.calls.length, res8?.kind === "log_meal" ? res8.items.map((it) => it.sanity?.status) : []])
      .toEqual([1, ["ok", "unknown", "unknown", "unknown", "unknown", "unknown", "unknown", "unknown"]]);
  });

  it("keeps the scheduled work open until the checked warning is saved", async () => {
    const draft = annotate(barcode(130, [])), { client, writes } = clientWrites();
    const check = vi.fn(async () => {
      await new Promise((done) => setTimeout(done, 20));
      return { sanityStatus: "warn" as const, warnings: [{ itemId: food.foodRefId, kind: "not_food" as const, level: "not_food" as const,
        message: "This may not be food or drink." }] };
    });
    let after: Promise<unknown> | undefined;
    startPersistedCoachSanity(client, "user-1", "message-1", { blocks: [block(draft)] }, new AbortController().signal,
      { check: check as never, schedule: (task) => { after = Promise.resolve(task()); } });
    await after;
    expect(writes).toHaveLength(1);
    expect(JSON.stringify(writes[0])).toContain("This may not be food or drink.");
  });

  it("isolates client graphs, strips private fields, and invokes sanity strictly after persist", () => {
    for (const entry of ["lib/capture/propose.ts", "lib/coach/ui-blocks.ts"]) {
      const g = graphFrom(entry);
      expect({ offenders: [...g.keys()].filter((f) => f.startsWith("lib/ai/")),
        nextServer: [...g].filter(([, s]) => /["']next\/server["']/.test(s)).map(([f]) => f) })
        .toEqual({ offenders: [], nextServer: [] });
    }
    const draft = sanityDraftFromItem({ itemId: "item-1", name: "Cooked rice", brand: "Plain Foods", description: "Long grain",
      preparation: "cooked", ingredientsText: "rice, water", grams: 180, kcalPer100g: 128, catalogFoodRevisionId: 77,
      ...({ note: "private-note", condition: "private-condition", weight: 123 }) });
    expect(draft).toMatchObject({ food: { name: "Cooked rice", brand: "Plain Foods", description: "Long grain",
      preparation: "cooked", ingredientsText: "rice, water" }, amounts: { gramsPerServing: 180, kcalPerServing: 230.4 } });
    expect(JSON.stringify(draft)).not.toMatch(/private|condition|weight/i);
    for (const [file, marker] of [
      ["../../lib/server/coach-turn/finish.ts", "await save(client, threadId, [userRow, assistantRow]"],
      ["../../lib/server/coach-attachments.ts", "await persist(client, threadId, [userRow, assistantRow]"],
    ] as const) {
      const src = readFileSync(new URL(file, import.meta.url), "utf8");
      const persistAt = src.indexOf(marker), sanityAt = src.indexOf("startPersistedCoachSanity(", persistAt);
      expect([persistAt > 0, sanityAt > persistAt, src.slice(sanityAt).match(/startPersistedCoachSanity\(/g)?.length])
        .toEqual([true, true, 1]);
    }
  });
});
