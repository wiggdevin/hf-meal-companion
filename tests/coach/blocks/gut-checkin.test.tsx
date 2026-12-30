// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bindAccount, unbindAccount } from "@/lib/device/account";

const detail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/recipe-catalog-client", async (original) => ({
  ...(await original<typeof import("@/lib/recipe-catalog-client")>()), getCatalogRecipe: detail,
  getCatalogFavorite: vi.fn(async () => ({ favorite: false, revision: 0 })),
}));
vi.mock("@/lib/recipe-access-client", async (original) => ({
  ...(await original<typeof import("@/lib/recipe-access-client")>()), useRecipeAccess: () => ({ enabled: true, loading: false }),
}));

import { BLOCK_KINDS, renderBlock } from "@/components/coach/blocks";
import RecipeResultsBlock from "@/components/coach/blocks/recipe_results";
import { coachActionWireSchema, groundActions, type CoachAction, type CoachActionInput } from "@/lib/coach/actions";
import { isDirectBlockTool, runDirectBlockTool, type BlockHydrationContext } from "@/lib/coach/blocks";
import { validateToolCall } from "@/lib/coach/dispatch";
import { lookupTool } from "@/lib/coach/registry";
import type { UiBlock } from "@/lib/coach/ui-blocks";
import { blockContext } from "@/tests/coach/blocks-client/fixtures";
import { eligibleRecipe, makeHydrationCtx, makeIdea } from "@/tests/coach/blocks/_w4c1_b2_helpers";
import { barcodeResponse } from "@/tests/coach/editors/fixtures";
import { TEST_PROFILE } from "@/tests/helpers/constraint-profile";

const TODAY = "2026-12-08", NOTICE = "No exact match, closest recipes", R1 = "11111111-1111-4111-8111-111111111111";
const settle = () => act(async () => {});
const hydration = () => makeHydrationCtx("gut-block-1", { date: TODAY, tz: "UTC",
  admin: new Proxy({}, { get: () => { throw new Error("gut_checkin must not read"); } }) as BlockHydrationContext["admin"] });
const idea = makeIdea("White rice", R1, { wish: "Rice bowl" });
const valid: [UiBlock, string][] = [
  [{ kind: "log_draft", v: 1, id: "draft-v", source: "barcode", localDate: "2026-09-19",
    draft: barcodeResponse, policy: { blocked: false }, status: "dismissed" }, "Dismissed"],
  [{ kind: "chart", v: 1, id: "chart-v", chart: "weight_trend", unit: "lb", caption: "Weight this month",
    series: [{ label: "Weight", points: [{ x: "2026-09-19", y: 127 }] }] }, "Weight this month"],
  [{ kind: "quick_replies", v: 1, id: "quick-v", options: ["Show today", "Plan tomorrow"] }, "Show today"],
  [{ kind: "food_search", v: 1, id: "search-v", query: "rice", intent: "log", truncated: false,
    results: [{ foodRefId: R1, revisionId: "71", name: "White rice", kcalPer100g: 130,
      status: "neutral", blocked: false }] }, "White rice"],
  [{ kind: "food_ideas", v: 1, id: "ideas-v", ideas: [idea] }, "White rice"],
  [{ kind: "dietary_profile_proposal", v: 1, id: "profile-v", profileId: "vegan", label: "Vegan",
    do: ["Offer plant-based proteins."], dont: ["Treat honey as vegan."], requiresUserConfirmation: true,
    items: [{ facet: "contains_animal_product", strength: "never", hardBasis: "user_rule" }] }, "Vegan"],
  [{ kind: "next_action_chip", v: 1, id: "chip-v", action: "log_meal", label: "Log your next meal" }, "Log your next meal"],
];
const malformed = [
  { kind: "chart", v: 1, id: "chart-b", chart: "weight_trend", unit: "lb", caption: "Missing series" },
  { kind: "quick_replies", v: 1, id: "quick-b", options: "not an array" },
  { kind: "food_search", v: 1, id: "search-b", query: "rice", intent: "log", truncated: false,
    results: [{ foodRefId: "ref", revisionId: "71", name: "Rice", kcalPer100g: "130", status: "neutral" }] },
  { kind: "food_ideas", v: 1, id: "ideas-b", ideas: [{ ...idea, totals: "not totals" }] },
  { kind: "log_draft", v: 1, id: "draft-b", source: "barcode", localDate: "2026-09-19", policy: { blocked: false }, status: "pending" },
  { kind: "dietary_profile_proposal", v: 1, id: "profile-b", profileId: "vegan", label: "Vegan", do: [], dont: [], items: [] },
  { kind: "next_action_chip", v: 1, id: "chip-b", action: "not_a_real_action", label: "Log your next meal" },
];
const satay = () => {
  const stored = [eligibleRecipe({ recipeId: "id-Satay", name: "Satay" })];
  detail.mockImplementation(async (id: string) => stored.find((row) => row.recipeId === id)!);
  return stored;
};

beforeEach(() => { unbindAccount(); bindAccount(R1); detail.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("gut_checkin, recipe_results notice, and client block registry", () => {
  it("runs gut_checkin read-only once/turn, queues log_gut on tap, and refuses model log_gut", async () => {
    expect([isDirectBlockTool("gut_checkin"), lookupTool("gut_checkin")?.effect, lookupTool("gut_checkin")?.maxCallsPerTurn,
      validateToolCall("gut_checkin", {}).ok, validateToolCall("gut_checkin", { date: "2026-12-07" }).ok])
      .toEqual([true, "read", 1, true, true]);
    expect(await runDirectBlockTool("gut_checkin", {}, hydration())).toEqual({
      block: { kind: "gut_checkin", v: 1, id: "gut-block-1", date: TODAY }, data: { ok: true, block: "gut_checkin", date: TODAY },
    });
    expect((await runDirectBlockTool("gut_checkin", { date: "2026-12-06" }, hydration())).block)
      .toMatchObject({ kind: "gut_checkin", date: "2026-12-06" });
    const future = await runDirectBlockTool("gut_checkin", { date: "2026-12-09" }, hydration());
    expect([future.block, future.data, renderBlock({ kind: "gut_checkin", v: 1, id: "x", date: "tomorrow" }, blockContext())])
      .toMatchObject([null, { available: false }, null]);
    const queued: CoachAction[] = [], { block } = await runDirectBlockTool("gut_checkin", {}, hydration());
    render(renderBlock(block, blockContext({ applyAction: (action) => { queued.push(action); } }))!);
    for (const name of [/good/i, /iffy/i, /flare/i]) expect(screen.getByRole("button", { name })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /flare/i }));
    for (const b of screen.queryAllByRole("button")) fireEvent.click(b);
    expect(queued).toEqual([{ kind: "log_gut", actionId: expect.any(String), flagged: [], date: TODAY, state: "flare" }]);
    const wire = coachActionWireSchema.safeParse({ kind: "log_gut", stringArgs: ["iffy"] });
    const ports = { searchFoods: async () => [], newActionId: () => "a1" };
    const g = await groundActions("u1", [wire.data as CoachActionInput], TEST_PROFILE, ports);
    expect([wire.success, g.actions, g.clarifications.length]).toEqual([true, [], 1]);
  });

  it.each([[false, true], [true, false], [undefined, false]] as const)("recipe notice=%s when exactMatch=%s", async (em, shown) => {
    render(<RecipeResultsBlock blockId="b" recipes={satay()} {...(em === undefined ? {} : { exactMatch: em })} />);
    await settle(); await settle();
    expect(Boolean(screen.queryByText(NOTICE))).toBe(shown);
    if (shown) expect(screen.getByRole("button", { name: /Satay/ })).toBeTruthy();
  });

  it("threads recipe exactMatch and validates registry kinds, valid fixtures, and malformed blocks", async () => {
    render(<>{renderBlock({ kind: "recipe_results", v: 1, id: "b1", recipes: satay(),
      limitations: [], exactMatch: false }, blockContext())}</>);
    await settle(); await settle();
    expect(screen.getByText(NOTICE)).toBeTruthy();
    expect([BLOCK_KINDS, renderBlock({ kind: "future", v: 1 }, blockContext()),
      renderBlock({ kind: "log_draft", v: 2 }, blockContext())]).toEqual([
      ["log_draft", "chart", "quick_replies", "food_search", "food_ideas", "recipe_results",
        "ui", "dietary_profile_proposal", "next_action_chip", "gut_checkin", "photos", "post_draft", "products", "calendar_events", "log_search"], null, null,
    ]);
    for (const [block, expectedText] of valid) {
      cleanup();
      expect(render(renderBlock(block, blockContext())).container.textContent).toContain(expectedText);
    }
    for (const block of malformed) {
      cleanup();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      render(<div aria-label="Conversation"><p>Message before</p>{renderBlock(block, blockContext())}<p>Message after</p></div>);
      expect(screen.getByLabelText("Conversation").textContent).toBe("Message beforeMessage after");
      expect(warn).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(`Invalid coach block ${JSON.stringify({ kind: block.kind, id: block.id })}`);
      warn.mockRestore();
    }
  });
});
