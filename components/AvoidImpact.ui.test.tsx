// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coachTurnRequestSchema } from "@/lib/coach/types";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import type { RecipeCandidate } from "@/lib/recipe-catalog/types";
import { TEST_USER } from "@/tests/helpers/account";
import { btn, fill, tap } from "@/tests/helpers/coloc/components/_helpers-a";

const io = vi.hoisted(() => ({
  postTurn: vi.fn(async (..._a: unknown[]) => ({
    suggestions: [], messages: [{ role: "assistant", content: "Keep the pasta; swap the garlic." }],
  })),
  saveItemOverride: vi.fn(async (..._a: unknown[]) => undefined),
  syncOnce: vi.fn(async (..._a: unknown[]) => ({ push: { failed: false } })),
  days: {} as Record<string, unknown>, recipes: [] as unknown[],
}));
vi.mock("@/lib/coach-client", () => ({ postTurn: io.postTurn }));
vi.mock("@/lib/plan-day-client", () => ({ saveItemOverride: io.saveItemOverride }));
vi.mock("@/lib/sync/client", () => ({ SYNCED_EVENT: "meal-companion:synced", syncOnce: io.syncOnce }));
vi.mock("@/lib/sync/idb", () => ({ allOps: async () => [] }));
vi.mock("@/lib/store", async (orig) => {
  const actual = await orig<typeof import("@/lib/store")>();
  return { ...actual, loadStore: () => ({ ...actual.defaultStore(), foods: {}, days: io.days }) };
});
vi.mock("@/lib/recipe-catalog-client", () => ({
  searchCatalogRecipes: async () => ({ recipes: io.recipes, count: io.recipes.length, limitations: [] }), getCatalogRecipe: vi.fn(),
}));
vi.mock("@/components/MyFoods", () => ({ AvoidFoods: () => <section aria-label="Avoid list" /> }));
vi.mock("@/components/AvoidRules", () => ({ default: () => null }));
vi.mock("@/components/RecipePlanFlow", () => ({ default: () => null }));

const {
  default: AvoidImpact, instanceWhen, ASK_COACH_MAX_MEALS, ASK_COACH_MAX_QUESTION, ASK_COACH_MAX_TEXT,
  askCapNotice, askCoachPayload, askCoachText, affectedLabel, impactRecipeOptions, impactSwipe,
} = await import("./AvoidImpact");

const long = (s: string, n: number) => `${s} `.padEnd(n, "x");
const d = (i: number) => `2026-10-${String(i).padStart(2, "0")}`;
type Inst = { date: string; slot: string; title: string; source: "recipe" | "edited"; matched: string };
const inst = (day: number, slot = "meal-1", title = `Garlic pasta ${day}`): Inst =>
  ({ date: d(day), slot, title, source: "edited", matched: "garlic" });
const cand = (id: string, name: string, ings: string[], status = "eligible", linked = false) => ({
  recipeId: id, revisionId: id, name, cuisine: "American", dishTags: [], totalMinutes: 20,
  eligibility: { status, reasons: [] },
  ingredients: ings.map((n) => ({ name: n, foodRefId: linked ? `ref-${n}` : null, foodDbId: null })),
}) as unknown as RecipeCandidate;

describe("AvoidImpact pure helpers", () => {
  it("handles swipe thresholds and filters checked ingredients before ranking", () => {
    expect([impactSwipe(-90, 12), impactSwipe(90, -12)]).toEqual(["remove", "remix"]);
    for (const [dx, dy] of [[-90, 110], [90, -90], [-60, 0]]) expect(impactSwipe(dx, dy)).toBeNull();
    const cur = { name: "Banana oats", cuisine: "American", dishTags: [], totalMinutes: 20 };
    const opts = [cand("same", "Banana oats", ["banana", "oats"]), cand("b1", "Banana oats with cinnamon", ["banana", "oats"]),
      cand("b2", "Banana oats bowl", ["banana", "oats"]), cand("b3", "Banana oat breakfast", ["banana", "oats"]),
      cand("u1", "Lemon chicken unknown", ["chicken breast", "lemon"], "unknown"),
      cand("safe", "Lemon chicken", ["chicken breast", "lemon"])];
    const rule = { kind: "ingredient" as const, q: "banana", catalogFoodId: null };
    expect(impactRecipeOptions(cur, opts, rule, "same").map((r) => r.recipeId)).toEqual(["safe"]);
    const linked = [cand("safe", "Lemon chicken", ["chicken breast", "lemon"], "eligible", true)];
    expect(impactRecipeOptions(cur, linked, { ...rule, catalogFoodId: 42 }).map((r) => r.recipeId)).toEqual(["safe"]);
  });

  it("deduplicates/caps/trims payloads, reports cap notices, and never renders 0+", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `${d(i + 1)}:meal-1`);
    expect(ASK_COACH_MAX_MEALS).toBe(12);
    expect(askCoachPayload("  Can I keep the pasta?  ", ["2026-10-01:meal-1", "2026-10-02:meal-2", "2026-10-01:meal-1"]))
      .toEqual({ question: "Can I keep the pasta?", affectedIds: ["2026-10-01:meal-1", "2026-10-02:meal-2"] });
    expect(askCoachPayload("Swap these?", [...ids, ...ids])?.affectedIds).toEqual(ids.slice(0, 12));
    expect(askCoachPayload("   \n ", ["2026-10-01:meal-1"])).toBeNull();
    expect(askCoachPayload("x".repeat(900), [])?.question).toHaveLength(ASK_COACH_MAX_QUESTION);
    expect(askCapNotice(30, 0)).toBe("Asking about the first 12 of 30 affected meals; select specific meals to choose which");
    expect([askCapNotice(12, 0), askCapNotice(30, 3)]).toEqual([null, null]);
    expect(askCapNotice(30, 15)).toBe("Asking about the first 12 of 15 selected meals; select fewer to choose which");
    expect([affectedLabel({ count: 0, complete: true }), affectedLabel({ count: 0, complete: false }),
      affectedLabel({ count: 3, complete: true }), affectedLabel({ count: 3, complete: false }, "saved future meals")])
      .toEqual(["No saved meals affected", "Check affected meals", "3 affected", "3+ affected saved future meals"]);
  });

  it("trims options before meal titles, never question or ids", () => {
    const base = { kind: "ingredient" as const, excluded: "garlic" };
    const mk = (n: number, len = 120) => Array.from({ length: n }, (_, i) =>
      ({ date: d(i + 1), slot: "meal-1", title: long(`Garlic pasta ${i + 1}`, len) }));
    const opts = (list: ReturnType<typeof mk>, len = 120) => list.map((it, i) =>
      ({ date: it.date, slot: it.slot, names: [long(`Option A${i + 1}`, len), long(`Option B${i + 1}`, len)] }));
    const sm = mk(2, 30);
    const full = askCoachText({ ...base, question: "Keep these?", items: sm, options: opts(sm, 20) });
    expect(full).toContain("Keep these?");
    for (const it of sm) expect(full).toContain(it.title.slice(0, 80));
    for (const r of opts(sm, 20)) expect(full).toContain(r.names[1]);
    const mid = mk(12, 60);
    const trimO = askCoachText({ ...base, question: long("Why?", 400), items: mid, options: opts(mid) });
    expect(trimO.length).toBeLessThanOrEqual(ASK_COACH_MAX_TEXT);
    for (const it of mid) expect(trimO).toContain(it.title);
    expect(trimO).not.toContain(opts(mid)[11].names[1]);
    const many = mk(20), q = long("Can these stay?", ASK_COACH_MAX_QUESTION);
    const trimT = askCoachText({ ...base, question: q, items: many, options: opts(many, 200) });
    expect([ASK_COACH_MAX_TEXT, trimT.length <= ASK_COACH_MAX_TEXT, trimT.startsWith(q)]).toEqual([2000, true, true]);
    for (const it of many) expect(trimT).toContain(`${it.date}:${it.slot}`);
    expect(trimT).not.toContain("Option A1"); expect(trimT).not.toContain(many[0].title.slice(0, 80));
  });
});

describe("AvoidImpact UI", () => {
  let instances: Inst[] = [];
  const qBox = () => screen.getByRole("textbox", { name: "Ask JADOS about these meals" });
  const send = () => btn("Send to JADOS") as HTMLButtonElement;
  const callText = () => (io.postTurn.mock.calls[0][0] as { text: string }).text;
  const ask = async (words: string) => { fill(qBox(), words); await act(async () => { tap("Send to JADOS"); }); };
  async function openAffected() {
    render(<AvoidImpact />);
    fill(screen.getByRole("textbox", { name: "Food or cuisine to check" }), "garlic");
    await act(async () => { tap("Check"); });
    tap(`${instances.length} affected saved future meals`);
    return screen.getByRole("dialog", { name: "Affected saved meals" });
  }

  beforeEach(() => {
    unbindAccount(); bindAccount(TEST_USER);
    io.postTurn.mockClear(); io.saveItemOverride.mockClear(); io.syncOnce.mockClear(); io.days = {}; io.recipes = [];
    instances = [inst(1), inst(2, "meal-2")];
    vi.stubGlobal("fetch", vi.fn(async (_i: string, init?: RequestInit) => new Response(JSON.stringify(
      init?.method === "POST" ? { byId: {} }
        : { instances, count: instances.length, complete: true, scope: "saved future meals", checkedFrom: "2026-09-28" },
    ), { status: 200, headers: { "content-type": "application/json" } })));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("lists actions, rejects blank, sends trimmed words, and caps ids to 12", async () => {
    const dialog = await openAffected();
    for (const item of instances) {
      const card = within(dialog).getByText(`${instanceWhen(item)} · ${item.title}`).closest("div") as HTMLElement;
      for (const a of ["Remove", "Remix", "Edit"]) expect(within(card).getByRole("button", { name: a })).toBeTruthy();
    }
    expect(send().disabled).toBe(true);
    await ask("   "); expect(send().disabled).toBe(true); expect(io.postTurn).not.toHaveBeenCalled();
    await ask("  Can I keep the pasta if I skip garlic?  ");
    expect(io.postTurn).toHaveBeenCalledTimes(1);
    for (const s of ["Can I keep the pasta if I skip garlic?", "2026-10-01:meal-1", "2026-10-02:meal-2"]) {
      expect(callText()).toContain(s);
    }
    expect(screen.getByText("Keep the pasta; swap the garlic.")).toBeTruthy();

    cleanup(); io.postTurn.mockClear();
    instances = Array.from({ length: 14 }, (_, i) => inst(i + 1));
    await openAffected();
    await ask("Which of these can stay?");
    expect(callText()).toContain("2026-10-12:meal-1");
    expect(callText()).not.toContain("2026-10-13:meal-1");
    expect(screen.queryByText(/Select up to 12/)).toBeNull();
  });

  it("protects eaten meals on Remove, keeps shortcut working, and fits worst-case inside schema", async () => {
    io.days = { "2026-10-01": { eaten: { "meal-1": true } } };
    const dialog = await openAffected();
    const card = within(dialog).getByText("Thu, Oct 1 · Meal 1 · Garlic pasta 1").closest("div") as HTMLElement;
    for (const a of ["Remove", "Remix", "Edit"]) expect(within(card).queryByRole("button", { name: a })).toBeTruthy();
    fireEvent.click(within(card).getByRole("button", { name: "Remove" }));
    await act(async () => { fireEvent.click(within(card).getByRole("button", { name: "Remove future instance" })); });
    expect(io.saveItemOverride).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("alert").textContent).toBe("This meal was already eaten and stays in your history.");
    await act(async () => { tap("Ask JADOS about selected"); });
    expect(callText()).toMatch(/^Suggest similar meal replacements for these exact future plan instances/);

    cleanup(); io.postTurn.mockClear(); io.days = {};
    instances = Array.from({ length: 12 }, (_, i) => inst(i + 1, "meal-1", long(`Garlic pasta ${i + 1}`, 120)));
    io.recipes = [1, 2, 3].map((i) => ({
      ...cand(`r${i}`, long(`Lemon chicken and rice bowl ${i}`, 120), ["rice"]), revisionId: `r${i}-v1`,
    }));
    await openAffected();
    const words = long("Can these meals stay on the plan if I swap the garlic for something milder", 500);
    await ask(words);
    const req = io.postTurn.mock.calls[0][0] as { text: string };
    expect(coachTurnRequestSchema.safeParse(req).success).toBe(true);
    expect(req.text.length).toBeLessThanOrEqual(2000);
    expect(req.text).toContain(words);
    for (const item of instances) expect(req.text).toContain(`${item.date}:${item.slot}`);
    io.postTurn.mockClear();
    await act(async () => { tap("Ask JADOS about selected"); });
    expect(coachTurnRequestSchema.safeParse(io.postTurn.mock.calls[0][0]).success).toBe(true);
    expect(callText()).toMatch(/^Suggest similar meal replacements for these exact future plan instances/);
  });
});
