import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { renderBlock } from "@/components/coach/blocks";
import { isDirectBlockTool, runDirectBlockTool, type BlockHydrationContext } from "@/lib/coach/blocks";
import { askedLine, cardTexts, hydrateShowCard, showCardArgsSchema, type CardContext, type ShowCardArgs } from "@/lib/coach/blocks/show-card";
import { lookupTool } from "@/lib/coach/registry";
import { proposeDraftSchema, uiBlockSchema, uiBlockV1Schema, type UiNode } from "@/lib/coach/ui-blocks";
import { captureProposal } from "@/tests/coach/editors/fixtures";

const context = {
  now: "2026-12-09T12:00:00Z", tz: "UTC", date: "2026-12-09",
  lists: { eats: [], avoid: [], eatsMore: 0, avoidMore: 0 }, recipes: [], recipesMore: 0,
  day: { date: "2026-12-09", dayType: "rest", consumedPartial: false, stillToEat: "1180 kcal 74P 110C 45F", entries: [],
    targets: { kcal: 2000, protein: 140, carbs: 200, fat: 70 }, consumed: { kcal: 820, protein: 66, carbs: 90, fat: 25 },
    remaining: { kcal: 1180, protein: 74, carbs: 110, fat: 45 }, slots: [
      { slot: "meal-2", label: "Meal 2", title: "Chicken, brown rice and broccoli", time: "12:30", state: "pending", prepAllowed: true,
        macros: "541 kcal 52P 56C 13F", totals: { kcal: 541, protein: 52, carbs: 56, fat: 13 },
        items: ["150 g Chicken breast - 248 kcal 46P 0C 5F", "1 cup Brown rice - 216 kcal 5P 45C 2F"] },
      { slot: "meal-3", label: "Meal 3", title: "No meal planned", time: "16:00", state: "empty",
        macros: "0 kcal 0P 0C 0F", totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, items: [] },
    ] },
} as unknown as CardContext;
const ch = (parts: unknown[], ctx: CardContext | null = context, title?: string) => {
  const args = showCardArgsSchema.parse({ ...(title ? { title } : {}), parts }) as ShowCardArgs;
  const b = hydrateShowCard("card-1", args, ctx);
  return b?.root.type === "card" ? b.root.children as UiNode[] : null;
};
const slot = (i: number) => context.day.slots[i];
const withSlot = (over: Record<string, unknown>) =>
  ({ ...context, day: { ...context.day, slots: [{ ...slot(0), ...over }] } }) as CardContext;
const dayWith = (over: Record<string, unknown>) => ({ ...context, day: { ...context.day, ...over } }) as CardContext;
const renderUi = (b: unknown, isLatestAssistant = true) =>
  renderToStaticMarkup(renderBlock(b, { sendText: vi.fn(), isLatestAssistant, commitLogDraft: vi.fn(), openFood: vi.fn() } as never)!);
const TREE = { kind: "ui", v: 1, id: "ui-1", root: { type: "card", title: "Lunch adjustment", children: [
  { type: "text", variant: "body", text: "Swap the rice for quinoa and you land on target." },
  { type: "metric_row", items: [{ label: "Calories", value: "450 kcal", delta: "-120" },
    { label: "Protein", value: "42 g", delta: "+10" }] },
  { type: "food_item", name: "Grilled chicken salad", detail: "200 g breast, greens, 10 ml olive oil", grams: 320 },
  { type: "list", rows: [{ title: "Quinoa, cooked", meta: "120 kcal", trailing: "100 g" }] },
  { type: "button_group", actions: [{ id: "apply", label: "Update Meal 2", variant: "primary" },
    { id: "keep", label: "Keep current", variant: "quiet" }] },
] } };

describe("show_card & ui blocks", () => {
  it("hydrates from account day, strips model fields, withholds unclear/empty/digit/link parts, and orders replies last", async () => {
    const [progress, meal] = ch([{ part: "progress", nutrients: ["protein", "kcal"], value: 9999 },
      { part: "meal", slot: "meal-2", kcal: 1 }], context, "Today")!;
    expect([progress, meal]).toMatchObject([
      { type: "progress", items: [{ nutrient: "protein", value: 66, target: 140 }, { nutrient: "kcal", value: 820, target: 2000 }] },
      { type: "meal", name: "Chicken, brown rice and broccoli", kcal: 541, protein: 52,
        eyebrow: "Meal 2 · 12:30 PM", items: ["150 g Chicken breast", "1 cup Brown rice"] },
    ]);
    expect(ch([{ part: "meal", slot: "meal-2", view: "prep", items: ["Invented food"], protein: 999 }])?.[0])
      .toMatchObject({ view: "prep", protein: 52, items: ["150 g Chicken breast", "1 cup Brown rice"] });
    expect([showCardArgsSchema.safeParse({ parts: [{ part: "meal", slot: "meal-2", view: "html" }] }).success,
      ch([{ part: "meal", slot: "meal-3", view: "prep" }]), ch([{ part: "meal", slot: "meal-3" }]),
      ch([{ part: "progress" }], null), ch([{ part: "progress" }], dayWith({ consumedPartial: true }))])
      .toEqual([false, null, null, null, null]);
    for (const prepAllowed of [false, undefined]) {
      const ctx = withSlot({ prepAllowed });
      expect([ch([{ part: "meal", slot: "meal-2", view: "prep", prepAllowed: true }], ctx),
        ch([{ part: "meal", slot: "meal-2" }], ctx)]).toEqual([null, null]);
    }
    const items = Array.from({ length: 9 }, (_, i) => `Food ${i}`);
    expect(ch([{ part: "meal", slot: "meal-2", view: "prep" }], withSlot({ items }))?.[0])
      .toMatchObject({ type: "meal", partialItems: true, items: items.slice(0, 8) });
    for (const state of ["eaten", "empty"]) expect(ch([{ part: "meal", slot: "meal-2" }], withSlot({ state }))).toBeNull();
    expect(ch([{ part: "progress" }, { part: "note", text: "Eat lunch soon." }], dayWith({ targets: null })))
      .toEqual([{ type: "note", text: "Eat lunch soon." }]);
    expect(ch([{ part: "replies", options: ["Log it", "log it", "Swap it"] }, { part: "note", text: "See www.example.com" },
      { part: "note", eyebrow: "Next", text: "  Lunch   covers most of your protein. " }])).toEqual([
      { type: "note", eyebrow: "Next", text: "Lunch covers most of your protein." },
      expect.objectContaining({ type: "button_group", actions: [
        expect.objectContaining({ label: "Log it", variant: "primary" }),
        expect.objectContaining({ label: "Swap it", variant: "outline" })] }),
    ]);
    const digit = hydrateShowCard("card-1", { title: "Day 3", parts: [{ part: "note", text: "You have 900 kcal left." },
      { part: "note", text: "Dinner is the big one." }] }, context);
    expect([digit?.root.type, (digit?.root as { title?: string }).title, ch([{ part: "note", text: "You have 900 kcal left." }])])
      .toEqual(["card", undefined, null]);
    const past = hydrateShowCard("card-1", { parts: [{ part: "progress" }] }, context, "2026-12-10");
    const today = hydrateShowCard("card-1", { parts: [{ part: "progress" }] }, context, "2026-12-09");
    expect([(past?.root as { children: UiNode[] }).children[0], (today?.root as { children: UiNode[] }).children[0]?.type,
      isDirectBlockTool("show_card"), lookupTool("show_card")?.effect])
      .toEqual([{ type: "text", variant: "eyebrow", text: "Wed, Dec 9" }, "progress", true, "read"]);
    const ctx = { context, newId: () => "id-1" } as unknown as BlockHydrationContext;
    expect([(await runDirectBlockTool("show_card", { parts: [{ part: "progress" }] }, ctx)).data,
      (await runDirectBlockTool("show_card", { parts: [{ part: "meal", slot: "meal-3" }] }, ctx)).block])
      .toEqual([{ ok: true, block: "card", parts: ["progress"] }, null]);
  });

  it("asks one question per card, and keeps the way to a page last", () => {
    const question = { part: "question", ask: "Which of these look good?", pick: "many", options: ["Tofu", "tofu", "Eggs"] };
    expect(ch([{ part: "link", page: "shop" }, { part: "replies", options: ["Later"] }, question,
      { part: "question", ask: "And which days?", options: ["Monday", "Friday"] }, { part: "note", text: "Pick a few." }])).toEqual([
      { type: "note", text: "Pick a few." }, { type: "question", ask: "Which of these look good?", pick: "many", options: ["Tofu", "Eggs"] },
      { type: "link", page: "shop" }]);
    expect([ch([{ ...question, options: ["Tofu", "TOFU"] }]), ch([{ ...question, ask: "Pick 2 of these" }]),
      ch([{ ...question, ask: "See https://example.com" }]), ch([{ ...question, pick: undefined }])?.[0]])
      .toEqual([null, null, null, expect.objectContaining({ pick: "one" })]);
    for (const page of ["/shop", "https://example.com", "admin"]) {
      expect(showCardArgsSchema.safeParse({ parts: [{ part: "link", page }] }).success).toBe(false);
    }
    const card = hydrateShowCard("card-1", showCardArgsSchema.parse({ parts: [question] }), context)!;
    expect([cardTexts(card), askedLine([{ kind: "chart" }, card]), askedLine([TREE]), askedLine(undefined)])
      .toEqual([{ said: ["Which of these look good?", "Tofu", "Eggs"], choices: ["Tofu", "Eggs"], joined: ["Which of these look good? Tofu", "Which of these look good? Eggs"], planned: [] }, "[asked on a card: Which of these look good? (Tofu / Eggs)]", null, null]);
  });

  it("never cuts a choice, lets a question name a meal, and says which parts are missing", async () => {
    const long = `${"Tofu with rice and greens and a side of "}halloumi`, question = { part: "question", ask: "Which one?", options: ["Tofu", "Eggs"] };
    const labels = (options: string[]) => (ch([{ ...question, options }])?.[0] as { options?: string[] } | undefined)?.options;
    expect([labels(["Tofu", "Eggs", long]), labels(["Tofu", long]), labels(["2 eggs", "At 12:30", "300 kcal", "40 g protein", "30g of carbs"])])
      .toEqual([["Tofu", "Eggs"], undefined, ["2 eggs", "At 12:30"]]);
    const own = ["2 eggs", "Under $8, high protein", "20 minutes, low carb", "Meal 2 protein", "150 g of tofu"];
    expect(labels(own)).toEqual(own);
    expect(labels(["Tofu", "400-calorie dinner", "Protein 40 g", "40g-protein bowl", "Under 10 g sugar", "+30 protein", "High protein 40 g"])).toBeUndefined();
    const fine = ["2 fat-free yogurts", "150 g tofu, high protein", "150 g rice, low fat"];
    expect(labels(fine)).toEqual(fine);
    expect(labels(["Tofu", "500 mg sodium", "1,200 kJ", "Calories: 400", "Protein: 40", "40 g of lean protein"])).toBeUndefined();
    expect([ch([{ ...question, ask: "What should change in Meal 2?" }])?.length, ch([{ ...question, ask: "Is 40 enough for Meal 2?" }])]).toEqual([1, null]);
    const told = async (...parts: unknown[]) => (await runDirectBlockTool("show_card", { parts },
      { context, newId: () => "id-1" } as unknown as BlockHydrationContext)).data;
    expect([await told(question, { part: "note", text: "You have 900 kcal left." }), await told(question, { part: "replies", options: ["Later"] })])
      .toEqual([expect.objectContaining({ parts: ["question"], notShown: ["note"], message: expect.any(String) }),
        { ok: true, block: "card", parts: ["question"] }]);
    expect(await told({ ...question, options: ["Tofu", "Eggs", "400 kcal bowl"] })).toMatchObject({ choicesNotShown: ["400 kcal bowl"] });
  });

  it("validates ui schemas/alternatives and renders generative cards and static trees safely", () => {
    const proposal = { ...captureProposal, items: [{ ...captureProposal.items[0],
      alternatives: [{ foodRefId: "ref-banana", catalogFoodRevisionId: 70, label: "Banana, raw", score: 0.9 }] }] };
    expect(proposeDraftSchema.parse(proposal).items[0].alternatives[0])
      .toMatchObject({ foodRefId: "ref-banana", catalogFoodRevisionId: 70 });
    expect([uiBlockV1Schema.safeParse(TREE).success, uiBlockSchema.safeParse(TREE).success]).toEqual([true, true]);
    const deep = { type: "card", children: [{ type: "card", children: [{ type: "card", children: [{ type: "card", children: [] }] }] }] };
    const bad = [{ ...TREE, root: { type: "iframe", src: "x" } }, { ...TREE, root: { ...TREE.root, style: { color: "red" } } },
      { ...TREE, root: { ...TREE.root, className: "bg-red-500" } }, { ...TREE, root: deep },
      { ...TREE, root: { type: "button_group", actions: [{ id: "a", label: "x", variant: "danger" }] } }];
    for (const b of bad) expect(uiBlockV1Schema.safeParse(b).success).toBe(false);
    const cardHtml = renderUi(hydrateShowCard("card-1", { parts: [{ part: "meal", slot: "meal-2" },
      { part: "progress", nutrients: ["protein"] }, { part: "note", text: "Lunch covers most of your protein." }] }, context));
    const replies = hydrateShowCard("card-1", { parts: [{ part: "note", text: "Lunch is next." },
      { part: "replies", options: ["Log lunch"] }] }, context);
    const treeHtml = renderUi(TREE);
    for (const s of ["Chicken, brown rice and broccoli", "data-after-dark-nutrition", "47%",
      "Lunch covers most of your protein."]) expect(cardHtml).toContain(s);
    for (const s of ["Lunch adjustment", 'class="gen-card', '<span class="kcal font-semibold tabular-nums">450</span> kcal',
      "Grilled chicken salad", "gen-list", 'data-variant="primary"', "Keep current"]) expect(treeHtml).toContain(s);
    expect([/style="[^"]*color/.test(cardHtml), renderUi(replies, true).includes("Log lunch"),
      renderUi(replies, false).includes("Log lunch")]).toEqual([false, true, false]);
  });
});
