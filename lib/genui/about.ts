import type { AskSource, SourceFlow } from "@/lib/coach/source";
import { specBuilder, type GenUiAction, type GenUiSpec } from "@/lib/genui/spec";

type Ask = readonly [eyebrow: string, label: string, text: string];
const SWAP: Ask = ["SWAP", "What could I swap?", "What could I swap in this recipe? Compare portions and macro changes."];
const BASKET: Ask = ["LIST", "Make a shopping list", "Make a shopping list from these ingredients. Let me review it before saving."];
const FITS: Ask = ["MY DAY", "Does it fit my day?", "Does this fit what I have left today? Show the impact on my day."];
/** The day page sends the time and the energy of the next meal, or only its date when no meal is ahead. That can be any day. */
const NO_MEAL: readonly Ask[] = [["DAY", "How does this day look?", "How does this day look? Compare what I ate with my plan."],
  ["TOMORROW", "What do I eat tomorrow?", "What do I eat tomorrow? Tell me what I can get ready now."],
  ["HUNGRY", "Something small now?", "I am still hungry. What small thing could I eat now? Show the impact on my day."]];
const ASKS: Record<SourceFlow, readonly Ask[]> = {
  swap: [SWAP, BASKET, FITS],
  basket: [BASKET, SWAP, FITS],
  today: [["SWAP", "What could I have instead?", "What could I have instead of this meal? Show the impact on my day."],
    ["LIGHTER", "Make this meal lighter", "Make this meal lighter and keep the protein."],
    ["LIST", "What do I need to buy?", "What do I still need to buy for this meal?"]],
  research: [["COMPARE", "Which one suits me?", "Compare these meals. Which one fits my targets, my time and my budget?"],
    ["SAVE", "Most protein for the money?", "Which of these meals gives the most protein for the money?"]],
  plan: [["TRAIN", "Fit it into my week", "Adapt this workout to my week. Show me a plan to review first."]],
};

/** What Dash shows when it opens from a recipe, a post or a meal: the text that goes with the question, and what to ask about it. */
export function aboutSpec({ title, text, flow }: AskSource): GenUiSpec {
  const ui = specBuilder();
  const tile = (eyebrow: string, label: string, press: GenUiAction, kind: "ask" | "tool") => ui.add("Tile", { eyebrow, label, kind }, { press });
  const card = ui.add("Card", { title }, { children: [ui.add("Source", { text }),
    ui.add("Text", { variant: "caption", text: "Only your question and this text go to your chat." })] });
  const asks = flow === "today" && !text.includes(" · ") ? NO_MEAL : ASKS[flow];
  const tiles = asks.map(([eyebrow, label, ask]) => tile(eyebrow, label, { name: "say", params: { text: ask } }, "ask"));
  if (flow === "plan") tiles.unshift(tile("BUILD", "Build a program from this", { name: "program", params: {} }, "tool"));
  return ui.build(ui.add("Screen", {}, { children: [card, ui.add("Tiles", {}, { children: tiles })] }));
}
