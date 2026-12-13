import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { renderBlock } from "@/components/coach/blocks";
import { hydrateShowCard, showCardArgsSchema, type ShowCardArgs } from "@/lib/coach/blocks/show-card";
import { runDirectBlockTool, isDirectBlockTool, type BlockHydrationContext } from "@/lib/coach/blocks";
import { lookupTool } from "@/lib/coach/registry";
import type { CardContext as CoachContext } from "@/lib/coach/blocks/show-card";
import type { UiNode } from "@/lib/coach/ui-blocks";

/** Generative cards (2026-12-09): the model picks parts; every number comes from the account's day. */
const context = {
  now: "2026-12-09T12:00:00Z", tz: "UTC", date: "2026-12-09",
  lists: { eats: [], avoid: [], eatsMore: 0, avoidMore: 0 }, recipes: [], recipesMore: 0,
  day: {
    date: "2026-12-09", dayType: "rest",
    targets: { kcal: 2000, protein: 140, carbs: 200, fat: 70 },
    consumed: { kcal: 820, protein: 66, carbs: 90, fat: 25 },
    remaining: { kcal: 1180, protein: 74, carbs: 110, fat: 45 },
    consumedPartial: false, stillToEat: "1180 kcal 74P 110C 45F", entries: [],
    slots: [
      { slot: "meal-2", label: "Meal 2", title: "Chicken, brown rice and broccoli", time: "12:30",
        state: "pending", prepAllowed: true, macros: "541 kcal 52P 56C 13F", totals: { kcal: 541, protein: 52, carbs: 56, fat: 13 },
        items: ["150 g Chicken breast - 248 kcal 46P 0C 5F", "1 cup Brown rice - 216 kcal 5P 45C 2F"] },
      { slot: "meal-3", label: "Meal 3", title: "No meal planned", time: "16:00", state: "empty",
        macros: "0 kcal 0P 0C 0F", totals: { kcal: 0, protein: 0, carbs: 0, fat: 0 }, items: [] },
    ],
  },
} as unknown as CoachContext;

const children = (args: ShowCardArgs, ctx: CoachContext | null = context) => {
  const block = hydrateShowCard("card-1", args, ctx);
  return block?.root.type === "card" ? block.root.children as UiNode[] : null;
};

describe("show_card hydration", () => {
  it("fills progress and the meal from the day, never from the model", () => {
    // A model that tries to send its own numbers has them stripped by the args schema.
    const args = showCardArgsSchema.parse({ title: "Today", parts: [
      { part: "progress", nutrients: ["protein", "kcal"], value: 9999 },
      { part: "meal", slot: "meal-2", kcal: 1 },
    ] });
    const [progress, meal] = children(args)!;
    expect(progress).toEqual({ type: "progress", items: [
      { nutrient: "protein", value: 66, target: 140 }, { nutrient: "kcal", value: 820, target: 2000 },
    ] });
    expect(meal).toMatchObject({ type: "meal", name: "Chicken, brown rice and broccoli", kcal: 541,
      protein: 52, eyebrow: "Meal 2 · 12:30 PM", items: ["150 g Chicken breast", "1 cup Brown rice"] });
  });

  it("lets Dash open prep without letting it supply ingredients or quantities", () => {
    const args = showCardArgsSchema.parse({ parts: [
      { part: "meal", slot: "meal-2", view: "prep", items: ["Invented food"], protein: 999 },
    ] });
    expect(children(args)?.[0]).toMatchObject({ view: "prep", protein: 52,
      items: ["150 g Chicken breast", "1 cup Brown rice"] });
    expect(showCardArgsSchema.safeParse({ parts: [{ part: "meal", slot: "meal-2", view: "html" }] }).success).toBe(false);
    expect(children({ parts: [{ part: "meal", slot: "meal-3", view: "prep" }] })).toBeNull();
  });

  it.each([false, undefined])("withholds a meal without a clear food-rule result (%s)", (prepAllowed) => {
    const ctx = { ...context, day: { ...context.day, slots: [{ ...context.day.slots[0], prepAllowed }] } };
    const args = showCardArgsSchema.parse({ parts: [{ part: "meal", slot: "meal-2", view: "prep", prepAllowed: true }] });
    expect(children(args, ctx)).toBeNull();
    expect(children({ parts: [{ part: "meal", slot: "meal-2" }] }, ctx)).toBeNull();
  });

  it("labels capped prep lists instead of implying all ingredients are shown", () => {
    const slot = { ...context.day.slots[0], items: Array.from({ length: 9 }, (_, i) => `Food ${i}`) };
    const ctx = { ...context, day: { ...context.day, slots: [slot] } };
    const meal = children({ parts: [{ part: "meal", slot: "meal-2", view: "prep" }] }, ctx)?.[0];
    expect(meal).toMatchObject({ type: "meal", partialItems: true, items: slot.items.slice(0, 8) });
  });

  it("drops a part with nothing true to show, and the card when none is left", () => {
    expect(children({ parts: [{ part: "meal", slot: "meal-3" }] })).toBeNull();
    expect(children({ parts: [{ part: "progress" }] }, null)).toBeNull();
    const partial = { ...context, day: { ...context.day, consumedPartial: true } } as CoachContext;
    expect(children({ parts: [{ part: "progress" }] }, partial)).toBeNull();
    const noTargets = { ...context, day: { ...context.day, targets: null } } as CoachContext;
    expect(children({ parts: [{ part: "progress" }, { part: "note", text: "Eat lunch soon." }] }, noTargets))
      .toEqual([{ type: "note", text: "Eat lunch soon." }]);
  });

  it("drops a note with a link and puts one deduplicated button row last", () => {
    const nodes = children({ parts: [
      { part: "replies", options: ["Log it", "log it", "Swap it"] },
      { part: "note", text: "See www.example.com" },
      { part: "note", eyebrow: "Next", text: "  Lunch   covers most of your protein. " },
    ] })!;
    expect(nodes.map((node) => node.type)).toEqual(["note", "button_group"]);
    expect(nodes[0]).toEqual({ type: "note", eyebrow: "Next", text: "Lunch covers most of your protein." });
    expect(nodes[1]).toMatchObject({ actions: [
      { label: "Log it", variant: "primary" }, { label: "Swap it", variant: "outline" },
    ] });
  });

  it("keeps numbers out of the model's words: a title or note with a digit is dropped", () => {
    const block = hydrateShowCard("card-1", { title: "Day 3", parts: [
      { part: "note", text: "You have 900 kcal left." }, { part: "note", text: "Dinner is the big one." },
    ] }, context);
    expect(block?.root).toMatchObject({ type: "card" });
    expect((block?.root as { title?: string }).title).toBeUndefined();
    expect(children({ parts: [{ part: "note", text: "You have 900 kcal left." }] })).toBeNull();
  });

  it("shows only a pending meal: an eaten or empty slot is dropped", () => {
    for (const state of ["eaten", "empty"]) {
      const day = { ...context.day, slots: [{ ...context.day.slots[0], state }] };
      expect(children({ parts: [{ part: "meal", slot: "meal-2" }] }, { ...context, day } as CoachContext)).toBeNull();
    }
  });

  it("names the day when the card is not about today", () => {
    const past = hydrateShowCard("card-1", { parts: [{ part: "progress" }] }, context, "2026-12-10");
    const nodes = (past?.root as { children: UiNode[] }).children;
    expect(nodes[0]).toEqual({ type: "text", variant: "eyebrow", text: "Wed, Dec 9" });
    const today = hydrateShowCard("card-1", { parts: [{ part: "progress" }] }, context, "2026-12-09");
    expect((today?.root as { children: UiNode[] }).children[0]?.type).toBe("progress");
  });

  it("is a registered direct block tool that tells the model only which parts it got", async () => {
    expect(isDirectBlockTool("show_card")).toBe(true);
    expect(lookupTool("show_card")?.effect).toBe("read");
    const ctx = { context, newId: () => "id-1" } as unknown as BlockHydrationContext;
    const ok = await runDirectBlockTool("show_card", { parts: [{ part: "progress" }] }, ctx);
    expect(ok.data).toEqual({ ok: true, block: "card", parts: ["progress"] });
    const none = await runDirectBlockTool("show_card", { parts: [{ part: "meal", slot: "meal-3" }] }, ctx);
    expect(none.block).toBeNull();
  });
});

describe("the generative parts render", () => {
  it("draws the meal with the meal card's panel, progress bars and a note, with no inline colour", () => {
    const block = hydrateShowCard("card-1", { parts: [
      { part: "meal", slot: "meal-2" }, { part: "progress", nutrients: ["protein"] },
      { part: "note", text: "Lunch covers most of your protein." },
    ] }, context);
    const html = renderToStaticMarkup(renderBlock(block, { sendText: vi.fn(), isLatestAssistant: true } as never)!);
    expect(html).toContain("Chicken, brown rice and broccoli");
    expect(html).toContain("data-after-dark-nutrition");
    expect(html).toContain("47%");
    expect(html).toContain("Lunch covers most of your protein.");
    expect(html).not.toMatch(/style="[^"]*color/);
  });

  it("shows the reply buttons only on the latest coach message", () => {
    const block = hydrateShowCard("card-1", { parts: [
      { part: "note", text: "Lunch is next." }, { part: "replies", options: ["Log lunch"] },
    ] }, context);
    const render = (isLatestAssistant: boolean) =>
      renderToStaticMarkup(renderBlock(block, { sendText: vi.fn(), isLatestAssistant } as never)!);
    expect(render(true)).toContain("Log lunch");
    expect(render(false)).not.toContain("Log lunch");
  });
});
