// @vitest-environment jsdom
/** Render spec for every coach card state plus interactive CoachSuggestion and WeighInField checks. */
import { existsSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup as html } from "react-dom/server";
import CoachScreen from "@/app/coach/CoachScreen";
import { CapabilitiesProvider } from "@/components/CapabilitiesProvider";
import CoachActionCard, { type CoachActionStatus } from "@/components/CoachActionCard";
import CoachComposedCard, { FIT_FALLBACK } from "@/components/CoachComposedCard";
import CoachMessage from "@/components/CoachMessage";
import CoachSuggestion from "@/components/CoachSuggestion";
import CoachSuggestions from "@/components/CoachSuggestions";
import { CoachErrorNotice } from "@/components/coach/CoachShell";
import SanityNotices from "@/components/coach/editors/SanityNotices";
import WeighInField from "@/components/coach/attachments/WeighInField";
import type { CoachAction, GroundedActionItem } from "@/lib/coach/actions";
import type { ComposedMeal } from "@/lib/coach/compose";
import type { CoachSuggestion as Suggestion } from "@/lib/coach/types";
import type { SanityAnnotation } from "@/lib/log/sanity-types";
import { clickBtn, has, noop, qBtn } from "./_kit";

vi.mock("next/navigation", () => ({ usePathname: () => "/coach", useRouter: () => ({ back: noop, push: noop, replace: noop }) }));
afterEach(cleanup);

const ACTION = { kind: "log_water", ml: 250, actionId: "a-1", flagged: [] } as unknown as CoachAction;
const TURN_FAILED = "JADOS is unavailable right now. Try again in a minute.";
const MEAL: ComposedMeal = {
  wish: "something with chicken", slot: "meal-2",
  items: [{ foodRefId: "r1", name: "Chicken", grams: 150 }, { foodRefId: "r2", name: "Rice", grams: 180 }] as ComposedMeal["items"],
  totals: { kcal: 620, protein: 48, carbs: 62, fat: 14 }, target: { kcal: 650, protein: 45, carbs: 65, fat: 18 },
  flagged: [], fitsTarget: true,
};
const sug = (over: Partial<Suggestion>): Suggestion =>
  ({ foodRefId: "r1", name: "Greek yoghurt", grams: 170, reason: null, verdict: "allowed", ...over });
const actionCard = (status: CoachActionStatus, action: CoachAction = ACTION, extra = {}) =>
  html(<CoachActionCard action={action} status={status} canUndo onRetry={noop} onUndo={noop} {...extra} />);
const screenHtml = (coach: boolean) =>
  html(<CapabilitiesProvider value={{ coach, scan: false, captureMethods: [] }}><CoachScreen /></CapabilitiesProvider>);

describe("CoachScreen and CoachErrorNotice", () => {
  it("shows unavailable without retry, available loading state, and turn failed notice card", () => {
    has(screenHtml(false), [TURN_FAILED, 'role="status"'], ["Retry loading"]);
    has(screenHtml(true), ["Loading your conversation…"], ["JADOS is unavailable right now"]);
    const notice = html(<CoachErrorNotice message={TURN_FAILED} retryable onRetry={noop} />);
    has(notice, ['role="alert"', TURN_FAILED, /class="[^"]*\bnotice\b[^"]*"/, 'data-tone="error"']);
    has(/<p\b[^>]*>/.exec(notice)?.[0] ?? "", ["text-caption"], ["color:"]);
    has(/<button[^>]*>Try again<\/button>/.exec(notice)?.[0] ?? "", ["min-h-11"], ["underline"]);
    has(html(<CoachErrorNotice message={TURN_FAILED} retryable={false} onRetry={noop} />), ['role="alert"', TURN_FAILED], ["<button"]);
  });
});

describe("CoachMessage", () => {
  it("renders inert characters and marks pending without fading settled bubbles", () => {
    has(html(<CoachMessage role="assistant" content="Try <b>oats</b> https://x.test" />), ["&lt;b&gt;oats&lt;/b&gt;"], ["<a "]);
    has(html(<CoachMessage role="user" content="two eggs" pending />), ['data-pending="true"', "text-charcoal"], ["opacity-60"]);
    has(html(<CoachMessage role="user" content="two eggs" />), ['data-chat-role="user"'], ["data-pending", "opacity-60"]);
  });
});

describe("CoachActionCard", () => {
  const logged = (item: Partial<GroundedActionItem>) => ({
    actionId: "a-3", kind: "log_meal", date: "2026-09-16", slot: "meal-2", flagged: [],
    items: [{ name: "Crackers", grams: 30, foodRefId: "r1", catalogFoodRevisionId: null, kcalPer100g: null,
      proteinPer100g: null, carbsPer100g: null, fatPer100g: null, verdict: "unverified", ...item }],
  }) as CoachAction;
  it.each([["pending", "Applying…"], ["applied", "Done"], ["failed", "Failed"], ["undoing", "Undoing…"], ["undone", "Undone"]] as const)(
    "names the %s status on the card", (status, copy) => { expect(actionCard(status)).toContain(copy); });
  it("renders thinking, calorie colour, notices only while applied, undo/retry, unknown kind, and allergen label gating", () => {
    const pending = actionCard("pending");
    has(pending, ['data-thinking="compact"', "Logging 1 cup (8 oz) of water"], ["animate-spin"]);
    expect(pending.match(/role="status"/g)).toHaveLength(1);
    has(actionCard("applied"), ["Logged 1 cup (8 oz) of water", "Undo"], ["Saved. Nutrition not fully checked."]);
    has(actionCard("failed"), ["That did not save.", "Undo again"]);
    has(actionCard("undone"), [], ["This was already undone."]);
    const meal = { actionId: "m-1", kind: "log_meal", date: "2026-09-16", slot: "meal-1", flagged: [],
      items: [{ name: "chicken", grams: 150, foodRefId: "33333333-3333-4333-8333-333333333333", catalogFoodRevisionId: 77,
        kcalPer100g: 165, proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 3.6, verdict: "allowed" }] } as unknown as CoachAction;
    has(actionCard("applied", meal), ['<span aria-hidden="true" class="font-semibold kcal">248</span>']);
    has(actionCard("applied", ACTION, { nutritionUnchecked: true }), ["Saved. Nutrition not fully checked."]);
    has(actionCard("undone", ACTION, { already: true }), ["This was already undone."]);
    const notices = ["Left out Peanuts: on your Avoid list.", "Left out Brie: not verified."];
    has(actionCard("applied", ACTION, { notices }), notices);
    has(actionCard("undone", ACTION, { notices }), [], [notices[0]]);
    has(actionCard("pending", ACTION, { notices }), [], [notices[0]]);
    has(actionCard("applied", { kind: "rearrange_pantry", actionId: "a-2", flagged: [] } as unknown as CoachAction), ["Updated your plan"]);
    for (const item of [{}, { marks: [{ facet: "peanut", source: "floor", outcome: "unknown" }] },
      { marks: [{ facet: "allergens", source: "ingredient", outcome: "unknown" }] },
      { marks: [{ facet: "vegetarian", source: "jev", outcome: "unknown" }, { facet: "sesame", source: "floor", outcome: "unknown" }] }]) {
      has(actionCard("applied", logged(item as Partial<GroundedActionItem>)), ["Crackers: not verified. Check the label."]);
    }
    has(actionCard("applied", logged({ sanity: { status: "unknown", warnings: [] },
      marks: [{ facet: "vegetarian", source: "jev", outcome: "unknown" }] })),
      ["We could not verify this food for your preferences."], ["Check the label."]);
    for (const item of [{ verdict: "allowed" }, { marks: [{ facet: "vegetarian", source: "jev", outcome: "unknown" }] },
      { marks: [{ facet: "halal", source: "profile", outcome: "unknown" }] }, { marks: [{ facet: "tuna_mercury", source: "floor", outcome: "unknown" }] },
      { marks: [{ facet: "peanut", source: "floor", outcome: "absent" }] }]) {
      has(actionCard("applied", logged(item as Partial<GroundedActionItem>)), [], ["Check the label."]);
    }
  });
});

describe("CoachComposedCard, CoachSuggestions, CoachSuggestion, SanityNotices, and WeighInField", () => {
  it("renders CoachComposedCard empty, fits, misses the slot, and no fit note fallback", () => {
    expect(html(<CoachComposedCard meal={{ ...MEAL, items: [] }} tz="UTC" onAction={noop} />)).toBe("");
    has(html(<CoachComposedCard meal={MEAL} tz="UTC" onAction={noop} />),
      ["fits what is left", '<strong class="kcal numeral text-numeral-md leading-none">620</strong>'], [FIT_FALLBACK]);
    has(html(<CoachComposedCard meal={{ ...MEAL, fitsTarget: false, fitNote: "22 g over on protein" }} tz="UTC" onAction={noop} />),
      ["22 g over on protein", 'target <span class="kcal font-semibold tabular-nums">650</span> kcal']);
    has(html(<CoachComposedCard meal={{ ...MEAL, fitsTarget: false }} tz="UTC" onAction={noop} />), [FIT_FALLBACK]);
  });
  it("renders CoachSuggestions and CoachSuggestion blocked, unverified, allowed, and allowed without a draft", () => {
    const list = (s: Suggestion[]) => html(<CoachSuggestions suggestions={s} draft={null} onOpenDraft={noop} />);
    has(list([sug({ verdict: "blocked", reason: "allergen:dairy" })]), ["line-through", "Contains dairy"], ["Log this"]);
    has(list([sug({ verdict: "unverified" })]), ["Unverified"], ["line-through"]);
    has(html(<CoachSuggestions suggestions={[sug({})]} onOpenDraft={noop}
      draft={{ draftId: "d1", slot: "snack", items: [{ foodRefId: "r1", name: "Greek yoghurt", grams: 170, catalogFoodRevisionId: null }] } as never} />),
      ["Log this", "Greek yoghurt"]);
    has(list([sug({})]), ["Greek yoghurt"], ["Log this", "line-through"]);
    const onLog = vi.fn();
    const { rerender } = render(<CoachSuggestion suggestion={sug({ name: "Oat drink", grams: 200, verdict: "unverified" })} onLog={onLog} />);
    expect(screen.getByText("Unverified") && qBtn("Log this") === null).toBe(true);
    fireEvent.click(screen.getByText("Unverified"));
    expect(screen.getByText(/Could not verify this food against your food rules/)).toBeTruthy();
    expect(screen.getByText(/nothing about its nutrition or taste/)).toBeTruthy();
    rerender(<CoachSuggestion suggestion={sug({ name: "Oat drink", grams: 200, verdict: "allowed" })} onLog={onLog} />);
    clickBtn("Log this"); expect(onLog).toHaveBeenCalledOnce();
  });
  it("renders SanityNotices silent, warning, not verified, and typical serving", () => {
    const portion: SanityAnnotation = { status: "warn", warnings: [{ itemId: "i1", kind: "portion", level: "large", message: "large" }] };
    const typical = { grams: 150, label: "1 bowl" };
    expect(html(<SanityNotices sanity={undefined} grams={150} policy={{ verdict: "allowed", marks: [] }} />)).toBe("");
    has(html(<SanityNotices sanity={portion} grams={400} policy={{ verdict: "allowed", marks: [] }} />),
      ["Looks like a large portion for one serving."], ["large</span>"]);
    has(html(<SanityNotices grams={150} sanity={{ status: "unknown", warnings: [] }}
      policy={{ verdict: "unverified", marks: [{ facet: "vegetarian", outcome: "unknown" }] }} />),
      ["We could not verify this food for your preferences."]);
    has(html(<SanityNotices sanity={portion} grams={400} policy={{ verdict: "allowed", marks: [] }}
      typicalServing={typical} onUseTypical={noop} />), ["Use typical serving"]);
    expect(html(<SanityNotices sanity={undefined} grams={400} policy={{ verdict: "allowed", marks: [] }}
      typicalServing={typical} onUseTypical={noop} />)).toBe("");
  });
  it("renders WeighInField idle and rejects an invalid number without logging or closing", () => {
    const props = { value: "", onValueChange: noop, onAsk: noop, onClose: noop };
    has(html(<WeighInField unit="kg" {...props} />), ['aria-label="Weight in kg"', 'aria-invalid="false"'], ["NaN"]);
    const [writer, onClose] = [{ log: vi.fn(), undo: vi.fn() }, vi.fn()];
    render(<WeighInField unit="kg" {...props} value="0" onClose={onClose} writer={writer} />);
    clickBtn("Log"); expect(screen.getByRole("alert").textContent).toBe("Enter your weight in kg.");
    expect(writer.log).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
  });
});

describe("the coach block specs already of record", () => {
  it.each([
    "tests/coach/blocks-client/log-draft.test.tsx", "tests/coach/blocks-client/chart.test.tsx",
    "tests/coach/blocks-client/food-search.test.tsx", "tests/coach/blocks-client/food-ideas.test.tsx",
    "tests/coach/blocks-client/quick-replies.test.tsx", "tests/coach/editors/editor-fields.test.tsx",
    "tests/coach/editors/sanity.test.tsx", "tests/coach/attachments.test.ts",
  ])("keeps %s as the spec of record", (spec) => { expect(existsSync(path.join(process.cwd(), spec))).toBe(true); });
});
