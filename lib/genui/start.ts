import type { ChatScope } from "@/components/dock/chat-scope";
import { dayLabel } from "@/lib/coach/actions/copy";
import type { GenUiProps } from "@/lib/genui/catalog";
import { specBuilder, type GenUiAction, type GenUiSpec } from "@/lib/genui/spec";
import type { Macros } from "@/lib/types";

/** What this phone knows about the day that Dash opens on. `eaten` is null when nothing is logged on it. */
export type StartReadings = { today: string; date: string; eaten: Macros | null; partial: boolean; targets: Macros | null; week: GenUiProps<"Bars">["days"] };

type Ask = [eyebrow: string, label: string, text: string];
type Screen = { ask: string; about: string; tiles: Ask[]; build?: "first" | "last" };

const DINNER: Ask = ["DINNER", "Find a dinner under $8", "Find me a dinner under $8 a serving."];
const PROTEIN: Ask = ["MACROS", "Check your protein", "Am I eating enough protein this week?"];

const DAY = { ask: "What caught your eye?", about: "Ask about a meal, send a photo, or build your week." };

function screenFor(scope: ChatScope, { today, date, eaten }: StartReadings): Screen {
  if (scope.kind === "global") return { ...DAY, build: "last",
    tiles: [["TODAY", "How is my day going?", "How is my day going, and what should I change?"], DINNER, PROTEIN] };
  switch (scope.page) {
    case "foods": return { ask: "What are we shopping for?", about: "Ask for a list, a cheaper swap, or a food to try.", tiles: [
      ["LIST", "Build my shopping list", "Build my shopping list for this week. Aim for the best quality at the lowest price, from one shop or two close together."],
      DINNER,
      ["SAVE", "Spend less, keep the quality", "What can I swap on my shopping list to spend less and keep the quality?"],
      ["TRY", "Try something new", "Suggest foods I have not tried that fit my rules, and ask me which ones look good."]] };
    case "body": return { ask: "What are we training for?", about: "Ask about your week, your weight, or what to eat around a session.", build: "first", tiles: [
      ["FUEL", "What to eat before training", "What should I eat before I train today?"],
      ["WEIGHT", "Read my weight trend", "How is my weight trending? Show me the chart."], PROTEIN] };
    case "settings": return { ask: "What should change?", about: "Ask about your goal, your targets, or your food rules.", tiles: [
      ["TARGETS", "Why these targets?", "Explain how my calories and protein were worked out."],
      ["GOAL", "Change my goal", "I want to change my goal. Ask me what you need to know."],
      ["TIMES", "Move my meal times", "I want to move my meal times. Ask me what suits my day."],
      ["RULES", "Check my food rules", "What do you keep off my plan, and why?"]] };
    case "today":
      if (date < today) return { ...DAY, build: "last", tiles: [
        ["THIS DAY", "How did this day go?", "How did this day go against my targets?"],
        ["LOG", "Add what I forgot", "I forgot to log something on this day. Ask me what it was."], PROTEIN] };
      if (date > today) return { ...DAY, build: "last", tiles: [
        ["THIS DAY", "What is planned?", "What is planned for this day?"],
        ["SWAP", "Swap a meal", "I want to swap a meal on this day. Ask me which one."], DINNER] };
      return { ...DAY, build: "last", tiles: [
        eaten ? ["NEXT", "What should I eat next?", "What should I eat next to finish today's targets?"]
          : ["LOG", "Log what I ate", "I want to log what I ate. Ask me what it was."],
        ["DINNER", "Make dinner lighter", "Make tonight's dinner lighter and keep the protein."],
        ["TODAY", "How is my day going?", "How is my day going, and what should I change?"]] };
  }
}

const NUTRIENTS = ["kcal", "protein", "carbs", "fat"] as const;
const NAMES = { kcal: "Calories", protein: "Protein", carbs: "Carbs", fat: "Fat" };

/** The first screen of Dash, for the page it opens on: what is true now, and what can be asked about it. */
export function startSpec(scope: ChatScope, now: StartReadings): GenUiSpec {
  const ui = specBuilder(), { targets } = now, page = scope.kind === "page" ? scope.page : null;
  const screen = screenFor(scope, now), day = now.date === now.today ? "today" : `on ${dayLabel(now.date)}`;
  const card = (title: string, ...children: string[]) => ui.add("Card", { title }, { children });
  const figures = (): string | null => {
    if (page === "foods") return null;
    if (page === "body") return now.week.some(({ value }) => value !== null) ? ui.add("Bars", { days: now.week }) : null;
    const known = targets ? NUTRIENTS.filter((n) => Math.round(targets[n]) > 0) : [];
    if (!targets || !known.length) return null;
    if (page === "settings") return card("Your targets today", ui.add("Metrics", { items: known.map((n) => ({
      label: NAMES[n], value: `${Math.round(targets[n]).toLocaleString("en-US")} ${n === "kcal" ? "kcal" : "g"}` })) }));
    if (now.date > now.today) return null;
    return card(now.eaten ? `Eaten ${day}` : `Nothing logged ${day}`,
      ui.add("Progress", { items: known.map((nutrient) => ({ nutrient, value: Math.round(now.eaten?.[nutrient] ?? 0), target: Math.round(targets[nutrient]) })) }),
      ...(now.partial ? [ui.add("Note", { text: "Some of this food has no full nutrition yet, so the real total is higher." })] : []));
  };
  const tile = ([eyebrow, label]: readonly [string, string, ...string[]], press: GenUiAction, kind: "ask" | "tool" = "ask") =>
    ui.add("Tile", { eyebrow, label, kind }, { press });
  const asks = screen.tiles.map((ask) => tile(ask, { name: "say", params: { text: ask[2] } }));
  const build = screen.build && tile(["TRAIN", "Build a training program"], { name: "program", params: {} }, "tool");
  const tiles = ui.add("Tiles", {}, { children: build ? screen.build === "first" ? [build, ...asks] : [...asks, build] : asks });
  return ui.build(ui.add("Screen", {}, { children: [figures() ?? ui.add("Greeting", { ask: screen.ask, about: screen.about }), tiles] }));
}
