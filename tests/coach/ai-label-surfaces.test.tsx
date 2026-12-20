// @vitest-environment jsdom
/** Where the AI label shows: once per AI-written item, never on app-written or unstamped content. */
import { cleanup, render, screen } from "@testing-library/react";
import { MotionConfig } from "motion/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CoachComposedCard from "@/components/CoachComposedCard";
import CoachMessage from "@/components/CoachMessage";
import type { CoachBlockContext } from "@/components/coach/blocks/context";
import FoodIdeasBlock from "@/components/coach/blocks/food_ideas";
import LogDraftBlock from "@/components/coach/blocks/log_draft";
import type { LogDraftBlockContext, LogDraftBlockV1 } from "@/components/coach/blocks";
import { footerMeals } from "@/components/coach/ShellComposedCards";
import type { CoachShellMessage } from "@/components/coach/attachments/shell-state";
import { DocumentOther } from "@/components/plan/DocumentPlan";
import IdeaCard from "@/components/plan/IdeaCard";
import PanelReview from "@/components/plan/PanelReview";
import type { ComposedMeal } from "@/lib/coach/compose";
import { BY_APP, byJev, byModel } from "@/lib/provenance";
import { barcodeResponse, captureProposal } from "@/tests/coach/editors/fixtures";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const labels = (root: ParentNode = document) =>
  Array.from(root.querySelectorAll("[data-ai-label]")).map((n) => n.getAttribute("data-ai-label"));
const MEAL: ComposedMeal = { wish: "Salmon and rice", slot: "meal-2",
  items: [{ foodRefId: "r1", name: "Salmon", grams: 140 }, { foodRefId: "r2", name: "Rice", grams: 180 }] as ComposedMeal["items"],
  totals: { kcal: 520, protein: 38, carbs: 50, fat: 16 }, target: { kcal: 650, protein: 45, carbs: 65, fat: 18 },
  flagged: [], fitsTarget: true } as ComposedMeal;

describe("AI labels across coach and plan surfaces", () => {
  it("labels model assistant bubbles, suggestion cards, capture reviews, documents, and food_ideas", () => {
    render(<CoachMessage role="assistant" content="Here is a lunch idea." provenance={byModel()} />);
    expect([labels(), Boolean(screen.getByText("Written by AI"))]).toEqual([["model"], true]);
    cleanup();
    render(<>
      <CoachMessage role="assistant" content="Legacy reply" />
      <CoachMessage role="assistant" content="Deflected" provenance={BY_APP} />
      <CoachMessage role="user" content="Mine" provenance={byModel()} />
      <CoachMessage role="assistant" content="Here is your week." provenance={byJev("coach-intent")} />
      <CoachMessage role="assistant" content="Moving lunch." provenance={byJev()} />
    </>);
    expect(labels()).toEqual([]);

    for (const [props, want] of [
      [{ tz: "UTC", onAction: () => {}, meal: { ...MEAL, rankNote: "fits 92 %, natural meal",
        provenance: byJev("suggest-options") } }, ["jev"]],
      [{ tz: "UTC", onAction: () => {}, meal: { ...MEAL, rankNote: "fits 92 %", provenance: BY_APP }, provenance: byModel() }, []],
      [{ tz: "UTC", onAction: () => {}, meal: MEAL, provenance: byModel() }, ["model"]],
      [{ tz: "UTC", onAction: () => {}, meal: { ...MEAL, rankNote: "a good fit" }, provenance: byModel() }, []],
      [{ tz: "UTC", onAction: () => {}, meal: { ...MEAL, rankNote: "fits 92 %" }, provenance: byModel() }, []],
      [{ tz: "UTC", onAction: () => {}, meal: { ...MEAL, rankNote: "fits 92 %, natural meal" } }, ["jev"]],
    ] as [Parameters<typeof CoachComposedCard>[0], string[]][]) {
      expect(labels(render(<CoachComposedCard {...props} />).container)).toEqual(want);
    }
    const idea = { label: "Meal 2", busy: false, placing: false, onPlace: () => {}, onSkip: () => {} };
    expect([labels(render(<IdeaCard {...idea} meal={{ ...MEAL, provenance: byJev("suggest-options") }} />).container),
      labels(render(<IdeaCard {...idea} meal={{ ...MEAL, provenance: BY_APP }} />).container)]).toEqual([["jev"], []]);

    const at = { localDate: "2026-10-04", tz: "UTC", eatenAt: new Date("2026-10-04T12:00:00Z") };
    const review = (draft: typeof captureProposal) => render(<MotionConfig reducedMotion="always">
      <PanelReview pending={{ draft, slot: "meal-2", at }} label="Meal 2"
        onConfirm={async () => null} onCancel={() => {}} onDone={() => {}} />
    </MotionConfig>).container;
    expect(labels(review({ ...captureProposal, provenance: byModel("capture-photo") }))).toEqual(["model"]);
    cleanup(); expect(labels(review(captureProposal))).toEqual([]);

    const ctx: LogDraftBlockContext = { tz: "UTC", onBlockStatus: vi.fn(), onSearchManually: vi.fn(), rerunAsLabel: vi.fn() };
    const blk: LogDraftBlockV1 = { kind: "log_draft", v: 1, id: "b1", source: "barcode", localDate: "2026-10-04", slot: "meal-2",
      draft: barcodeResponse, policy: { blocked: false }, status: "pending" };
    expect([
      labels(render(<LogDraftBlock ctx={ctx} block={{ ...blk, id: "b2", source: "capture", draft: captureProposal,
        provenance: byModel() }} />).container),
      labels(render(<LogDraftBlock ctx={ctx} block={{ ...blk, provenance: BY_APP }} />).container),
      labels(render(<DocumentOther provenance={byModel("plan-document")} />).container),
      labels(render(<DocumentOther provenance={BY_APP} />).container),
    ]).toEqual([["model"], [], ["model"], []]);

    const reply = (blocks: CoachShellMessage["blocks"]): CoachShellMessage =>
      ({ id: "m1", role: "assistant", content: "Ideas", seq: 2, blocks, provenance: byModel() });
    const other = { ...MEAL, wish: "Eggs and toast" };
    const shown = reply([{ kind: "food_ideas", v: 1, id: "b1", ideas: [{ ...MEAL }] }]);
    expect(footerMeals([MEAL, other], shown, true)).toEqual([{ meal: other, index: 1 }]);
    expect(footerMeals([MEAL, other], reply([]), true).map(({ index }) => index)).toEqual([0, 1]);
    expect(footerMeals([MEAL], shown, false)).toEqual([{ meal: MEAL, index: 0 }]);
    const bCtx = { tz: "UTC", provenance: byModel(), applyAction: vi.fn(), sendText: vi.fn() } as unknown as CoachBlockContext;
    expect(labels(render(<FoodIdeasBlock ctx={bCtx} block={{ kind: "food_ideas", v: 1, id: "b1", ideas: [{ ...MEAL }] }} />).container))
      .toEqual(["model"]);
  });
});
