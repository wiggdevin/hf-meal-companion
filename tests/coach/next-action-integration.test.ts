import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextBestAction, type NextActionFlags } from "@/lib/coach/next-action";
import { runTurn } from "@/lib/server/coach-turn";
import { emptyPorts, fakeDb, type Write } from "./_w4c2_db";

beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); });
afterEach(() => vi.unstubAllEnvs());

const NONE: NextActionFlags = { hasUnloggedMealToday: false, hasPendingProfileConfirmation: false,
  hasUncheckedLabelFood: false, hasSuggestionsAvailable: false };
const REQ = { threadId: null, messageId: "3f1b1a2c-0000-4000-8000-000000000099", text: "" };
const REF = "3f1b1a2c-0000-4000-8000-00000000001a";
const riceHit = (allergenTags?: string[]) => [{ foodRefId: REF, name: "rice", brand: null,
  kcalPer100g: 130, prefStatus: "eats" as const, ...(allergenTags ? { allergenTags } : {}) }];
const ports = emptyPorts({ dayTotals: async () => ({ local_date: "2026-09-11", nutrients: [] }),
  activeTargets: async () => ({ kcal_train: 2200, protein_g: 135 }),
  searchFoods: async () => riceHit(), getConstraints: async () => ({}) });
const blocks = (writes: Write[]) => (writes.filter((w) => w.table === "coach_messages").at(-1)!.row as
  { tool_calls: { blocks: { kind: string; action?: string }[] } }).tool_calls.blocks;
const turn = async (text: string, generate: unknown, deps: Record<string, unknown> = {}, extraReq: object = {}) => {
  const db = fakeDb({ saveTurn: true });
  const res = await runTurn(db.client, db.client, "u1", { ...REQ, text, ...extraReq },
    { generate: generate as never, ports, logEntryExists: async () => true, now: () => 0, newId: () => "id-1", ...deps });
  return { res, db, blocks: blocks(db.writes) };
};
const verified = { ...ports, searchFoods: async () => riceHit([]) };
const finalOf = (text: string, extra: object = {}) => vi.fn().mockResolvedValueOnce({ kind: "final", text, ...extra });

describe("nextBestAction ranking & tie-breaker", () => {
  it.each<[Partial<NextActionFlags>, string | null]>([
    [{}, null],
    [{ hasSuggestionsAvailable: true }, "pick_suggestion"],
    [{ hasUnloggedMealToday: true, hasPendingProfileConfirmation: true, hasUncheckedLabelFood: true, hasSuggestionsAvailable: true }, "confirm_rule"],
    [{ hasUnloggedMealToday: true, hasUncheckedLabelFood: true }, "check_label"],
    [{ hasUnloggedMealToday: true, hasSuggestionsAvailable: true }, "log_meal"],
    [{ hasPendingProfileConfirmation: true, hasSuggestionsAvailable: true }, "confirm_rule"],
  ])("ranks %o -> %s", async (over, kind) => {
    const res = await nextBestAction({ ...NONE, ...over });
    expect(res?.kind ?? null).toBe(kind);
    if (kind === "pick_suggestion") expect(res).toEqual({ kind, label: "Pick from your suggestions" });
  });
  it("calls Jev only on confirm_rule/check_label tie with safe fallback", async () => {
    const never = vi.fn(); await nextBestAction({ ...NONE, hasUnloggedMealToday: true }, never); expect(never).not.toHaveBeenCalled();
    const tie: NextActionFlags = { ...NONE, hasUnloggedMealToday: true, hasPendingProfileConfirmation: true, hasUncheckedLabelFood: true };
    const pick = vi.fn().mockResolvedValue("check_label");
    expect((await nextBestAction(tie, pick))?.kind).toBe("check_label");
    expect(pick).toHaveBeenCalledWith(["confirm_rule", "check_label"]);
    for (const fn of [undefined, vi.fn().mockResolvedValue(null), vi.fn().mockResolvedValue("pick_suggestion")]) {
      expect((await nextBestAction(tie, fn))?.kind).toBe("confirm_rule");
    }
    await expect(nextBestAction(tie, vi.fn().mockRejectedValue(new Error("timeout"))))
      .resolves.toEqual({ kind: "confirm_rule", label: "Confirm this rule" });
  });
});

describe("runTurn — next-action chip (§6, slice 7)", () => {
  it.each([true, false])("proposes check_label (unresolved) and pick/log (verified) for logged=%s", async (exists) => {
    const r1 = await turn("what should I eat", finalOf("Rice would fit well.", { suggestions: [{ name: "rice", grams: 150 }] }),
      { logEntryExists: async () => exists });
    expect(r1.blocks).toContainEqual(expect.objectContaining({ kind: "next_action_chip", action: "check_label" }));
    const g2 = vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods", args: { query: "rice" } }] })
      .mockResolvedValueOnce({ kind: "final", text: "Rice would fit well.", suggestions: [{ name: "rice", grams: 150 }] });
    const r2 = await turn("what should I eat", g2, { ports: verified, logEntryExists: async () => exists });
    expect(r2.blocks).toContainEqual(expect.objectContaining({
      kind: "next_action_chip", action: exists ? "pick_suggestion" : "log_meal" }));
  });

  it("omits pick_suggestion on log turns echoing logged food or composed ideas", async () => {
    const g1 = vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "search_foods", args: { query: "rice" } }] })
      .mockResolvedValueOnce({ kind: "final", text: "Logged 1 g of rice.", suggestions: [{ name: "Rice", grams: 1 }],
        actions: [{ kind: "log_meal", date: "2026-09-11", slot: "meal-1", items: [{ name: "rice", grams: 1 }] }] });
    const r1 = await turn("log 1 g of rice", g1, { ports: verified });
    expect(r1.blocks).not.toContainEqual(expect.objectContaining({ kind: "next_action_chip", action: "pick_suggestion" }));
    const idea = { wish: "rice", slot: null, items: [{ name: "rice", foodRefId: REF, catalogFoodRevisionId: 1, grams: 150,
      kcalPer100g: 130, proteinPer100g: 2.7, carbsPer100g: 28, fatPer100g: 0.3,
      macros: { kcal: 195, protein: 4, carbs: 42, fat: 0 }, verdict: "allowed" as const }],
    totals: { kcal: 195, protein: 4, carbs: 42, fat: 0 }, target: { kcal: 195, protein: 4, carbs: 42, fat: 0 },
    flagged: [], fitsTarget: true };
    const g2 = vi.fn().mockResolvedValueOnce({ kind: "tool", calls: [{ name: "compose_meal", args: { wish: "rice" } }] })
      .mockResolvedValueOnce({ kind: "final", text: "Logged 150 g of rice.",
        actions: [{ kind: "log_meal", date: "2026-09-11", slot: "meal-1", items: [{ name: "rice", grams: 150 }] }] });
    const r2 = await turn("log 150 g of rice", g2, { ports: { ...verified, compose: async () => idea } });
    expect(r2.blocks.some((b) => b.kind === "food_ideas")).toBe(true);
    expect(r2.blocks).not.toContainEqual(expect.objectContaining({ kind: "next_action_chip", action: "pick_suggestion" }));
  });

  it("omits chip when ineligible, aborted, non-final, or log read fails", async () => {
    expect((await turn("just checking in", finalOf("Sounds good."))).blocks.some((b) => b.kind === "next_action_chip")).toBe(false);
    const read2 = vi.fn().mockResolvedValue(false);
    const r2 = await turn("what should I eat", vi.fn().mockResolvedValueOnce({ kind: "abort", reason: "max_tool_calls" }),
      { logEntryExists: read2 });
    expect(r2.blocks.some((b) => b.kind === "next_action_chip")).toBe(false); expect(read2).not.toHaveBeenCalled();
    const read3 = vi.fn().mockResolvedValue(false);
    const g3 = vi.fn().mockResolvedValueOnce({ kind: "final", text: "I logged your meal." })
      .mockResolvedValue({ kind: "tool", calls: [{ name: "get_day", args: { date: "2026-10-05" } }] });
    const r3 = await turn("log my lunch", g3, { logEntryExists: read3, classifyIntent: async () => null,
      verifyReply: async () => ({ flagged: true, p: null }) });
    expect(g3).toHaveBeenCalledTimes(11); expect(r3.res.messages.at(-1)?.content).toMatch(/pin that one down/);
    expect(r3.blocks).toEqual([]); expect(read3).not.toHaveBeenCalled();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const r4 = await turn("just checking in", vi.fn().mockResolvedValue({ kind: "final", text: "Sounds good." }),
      { logEntryExists: async () => { throw new Error("private read detail"); } });
    expect(r4.res.messages.at(-1)?.content).toBe("Sounds good."); expect(r4.blocks).toEqual([]);
    expect(warn).toHaveBeenCalledWith("coach log entry read failed", { userId: "u1" }); expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it.each([[false, true], [true, false]])("shows log_meal chip only with no live entry (%s)", async (exists, show) => {
    const read = vi.fn().mockResolvedValue(exists);
    const r = await turn("just checking in", vi.fn().mockResolvedValue({ kind: "final", text: "Sounds good." }),
      { logEntryExists: read }, { now: "2026-10-06T05:30:00.000Z", tz: "America/Denver" });
    const chips = r.res.messages.at(-1)?.blocks?.filter((b) => b.kind === "next_action_chip") ?? [];
    expect(chips.some((c) => c.kind === "next_action_chip" && c.action === "log_meal" && c.label === "Log your next meal")).toBe(show);
    expect(read).toHaveBeenCalledWith(r.db.client, "u1", "2026-10-05", expect.any(AbortSignal));
  });

  it("aborts in-flight log read when reply deadline expires", async () => {
    vi.useFakeTimers(); const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const aborted = vi.fn(); let started!: () => void;
      const ready = new Promise<void>((r) => { started = r; });
      const p = turn("just checking in", vi.fn().mockResolvedValue({ kind: "final", text: "Sounds good." }), {
        replyDeadlineMs: 100, logEntryExists: async (_c: unknown, _u: string, _d: string, sig?: AbortSignal) => {
          started();
          return new Promise<boolean>((_r, rej) => sig?.addEventListener("abort", () => {
            aborted(); rej(new Error("request aborted"));
          }, { once: true }));
        },
      });
      await ready; await vi.advanceTimersByTimeAsync(101);
      expect((await p).blocks).toEqual([]); expect(aborted).toHaveBeenCalledTimes(1); expect(warn).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); vi.useRealTimers(); }
  });
});
