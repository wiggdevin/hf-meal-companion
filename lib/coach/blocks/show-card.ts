// Pure generative card hydrator: model chooses parts and order, server fills every number from CardContext.
import { z } from "zod";
import type { CardTexts } from "@/lib/coach/card-words";
import { SLOT_IDS } from "@/lib/coach/types";
import { UI_NUTRIENTS, UI_PAGES, uiBlockV1Schema, type UiBlockV1, type UiNode } from "@/lib/coach/ui-blocks";
import type { Macros } from "@/lib/types";

export type CardContext = {
  date: string;
  day: {
    targets: Macros | null; consumed: Macros; consumedPartial: boolean; nutritionUnchecked?: true;
    slots: readonly {
      slot: string; label: string; title: string; time: string;
      state: "empty" | "eaten" | "pending"; items: readonly string[]; prepAllowed?: boolean; totals: Macros;
    }[];
  };
};

const URL = /(?:https?:\/\/|www\.)/i;
/** A meal's own name is not a figure. */
const MEAL_NAME = /\bmeals? [1-9]\b/gi;
/** The app fills in every amount of energy and nutrients, so a choice cannot carry one, in any order ("40g-protein", "Protein 40 g"). */
const ENERGY = "k?cals?|k?calories?|kj|kilojoules?", NUTRIENT = "(?:protein|carb(?:s|ohydrates?)?|fats?|fib(?:er|re)|sugars?|salt|sodium|macros?)\\b(?![\\s-]free\\b)";
const MASS = "(?:g|mg|mcg|grams?|milligrams?)\\b";
/** Behind an amount of food, what the food is like is no figure: "150 g rice, low fat". */
const LIKE = "(?<!\\b(?:low|lower|high|higher|full|reduced|zero|non)[\\s-])";
const NUTRITION_FIGURE = new RegExp([
  `\\d[\\s-]*(?:${ENERGY})\\b`, `\\b(?:kcal|calories|kj)\\b\\D{0,12}\\d`,
  `\\d[\\s-]*${NUTRIENT}`, `\\b${NUTRIENT}[\\s:=~+-]*\\d+(?:[.,]\\d+)?\\s*(?:%|${MASS}|$)`,
  `\\d[\\s-]*${MASS}.*\\b${LIKE}${NUTRIENT}`,
].join("|"), "i");
const CHOICE_MAX = 40;
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;

export const showCardArgsSchema = z.object({
  title: z.string().max(60).optional(),
  parts: z.array(z.discriminatedUnion("part", [
    z.object({ part: z.literal("progress"), nutrients: z.array(z.enum(UI_NUTRIENTS)).min(1).max(4).optional() }),
    z.object({ part: z.literal("meal"), slot: z.enum(SLOT_IDS), view: z.enum(["plate", "prep"]).optional() }),
    z.object({ part: z.literal("note"), eyebrow: z.string().max(40).optional(), text: z.string().min(1).max(280) }),
    z.object({ part: z.literal("question"), ask: z.string().min(1).max(160), pick: z.enum(["one", "many"]).optional(),
      options: z.array(z.string().min(1).max(160)).min(2).max(8) }),
    z.object({ part: z.literal("link"), page: z.enum(UI_PAGES) }),
    z.object({ part: z.literal("replies"), options: z.array(z.string().min(1).max(160)).min(1).max(3) }),
  ])).min(1).max(5),
});
export type ShowCardArgs = z.infer<typeof showCardArgsSchema>;

function clean(value: string | undefined, max: number, digits = true): string | null {
  const collapsed = (value ?? "").replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  if (!collapsed || URL.test(collapsed) || (!digits && /\d/.test(collapsed.replace(MEAL_NAME, "")))) return null;
  const points = Array.from(collapsed).slice(0, max);
  while (points.join("").length > max) points.pop(); // respect UTF-16 schema limit without splitting emoji
  return points.join("").trim() || null;
}

function clock(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return !Number.isFinite(h) || !Number.isFinite(m) ? time : `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

function choices(options: readonly string[]): string[] {
  const seen = new Set<string>();
  return options.flatMap((raw) => {
    // Never cut: the end of a choice can be the food that the person must not eat.
    const label = clean(raw, raw.length);
    const key = label?.toLocaleLowerCase("en-US");
    if (!label || !key || label.length > CHOICE_MAX || NUTRITION_FIGURE.test(label.replace(MEAL_NAME, "")) || seen.has(key)) return [];
    seen.add(key);
    return [label];
  });
}

function partNode(part: ShowCardArgs["parts"][number], context: CardContext | null, index: number): UiNode | null {
  if (part.part === "progress") {
    const targets = context?.day.targets;
    if (!context || !targets || context.day.consumedPartial || context.day.nutritionUnchecked) return null;
    const items = [...new Set(part.nutrients ?? UI_NUTRIENTS)].flatMap((n) =>
      targets[n] > 0 ? [{ nutrient: n, value: Math.max(0, context.day.consumed[n]), target: targets[n] }] : []);
    return items.length ? { type: "progress", items } : null;
  }
  if (part.part === "meal") {
    const slot = context?.day.slots.find((row) => row.slot === part.slot);
    if (!slot || slot.state !== "pending" || slot.totals.kcal <= 0 || slot.prepAllowed !== true) return null;
    return {
      type: "meal", view: part.view ?? "plate",
      eyebrow: `${slot.label} · ${clock(slot.time)}`.slice(0, 40), name: slot.title.slice(0, 160),
      kcal: slot.totals.kcal, protein: slot.totals.protein, carbs: slot.totals.carbs, fat: slot.totals.fat,
      ...(slot.items.length > 8 ? { partialItems: true as const } : {}),
      items: slot.items.slice(0, 8).map((line) => line.split(" - ")[0].slice(0, 120)).filter(Boolean),
    };
  }
  if (part.part === "note") {
    const text = clean(part.text, 280, false);
    if (!text) return null;
    const eyebrow = clean(part.eyebrow, 40, false);
    return eyebrow ? { type: "note", eyebrow, text } : { type: "note", text };
  }
  if (part.part === "link") return { type: "link", page: part.page };
  const labels = choices(part.options);
  if (part.part === "question") {
    const ask = clean(part.ask, 160, false);
    return ask && labels.length > 1 ? { type: "question", ask, pick: part.pick ?? "one", options: labels } : null;
  }
  return labels.length ? {
    type: "button_group",
    actions: labels.map((label, i) => ({ id: `r${index}-${i}`, label, variant: i === 0 ? "primary" : "outline" })),
  } : null;
}

export function hydrateShowCard(id: string, args: ShowCardArgs, context: CardContext | null, today?: string): UiBlockV1 | null {
  const drawn = args.parts.flatMap((part, i) => { const node = partNode(part, context, i); return node ? [node] : []; });
  // One thing to answer per card, below what it is about: a question, or else the replies. The way to a page is last.
  const first = (type: UiNode["type"]) => drawn.filter((n) => n.type === type).slice(0, 1);
  const question = first("question");
  const children = [...drawn.filter((n) => n.type !== "question" && n.type !== "button_group" && n.type !== "link"),
    ...(question.length ? question : first("button_group")), ...first("link")];
  if (!children.length) return null;
  if (context && today && context.date !== today && children.some((n) => n.type === "progress" || n.type === "meal")) {
    const text = new Date(`${context.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    children.unshift({ type: "text", variant: "eyebrow", text });
  }
  const title = clean(args.title, 60, false);
  const parsed = uiBlockV1Schema.safeParse({ kind: "ui", v: 1, id, root: { type: "card", ...(title ? { title } : {}), children } });
  return parsed.success ? parsed.data : null;
}

/** The question of a stored card with its choices, for the next turn: the answer alone ("Tofu, eggs") says little. */
export function askedLine(blocks: unknown): string | null {
  for (const raw of Array.isArray(blocks) ? blocks : []) {
    const block = uiBlockV1Schema.safeParse(raw);
    const parts = block.success && block.data.root.type === "card" ? block.data.root.children as UiNode[] : [];
    for (const part of parts) if (part.type === "question") return `[asked on a card: ${part.ask} (${part.options.join(" / ")})]`;
  }
  return null;
}

const PART_TYPES: Record<ShowCardArgs["parts"][number]["part"], UiNode["type"]> = {
  progress: "progress", meal: "meal", note: "note", question: "question", link: "link", replies: "button_group",
};
/** The kinds of part that were asked for and are not on the card, so the reply does not point at them. */
export function partsLeftOut(args: ShowCardArgs, shown: readonly UiNode[]): string[] {
  const types = new Set(shown.map((node) => node.type));
  if (types.has("question")) types.add("button_group"); // Replies step aside for a question.
  return [...new Set(args.parts.map(({ part }) => part))].filter((part) => !types.has(PART_TYPES[part]));
}

/** The choices that were asked for and are not on the card, so the reply does not name one that nobody can see. */
export function choicesLeftOut(args: ShowCardArgs, shown: readonly UiNode[]): string[] {
  const key = (label: string) => clean(label, label.length)?.toLocaleLowerCase("en-US") ?? "";
  return shown.flatMap((node) => {
    const [part, labels] = node.type === "question" ? ["question", node.options] as const
      : node.type === "button_group" ? ["replies", node.actions.map((a) => a.label)] as const : [null, []] as const;
    const on = new Set(labels.map(key));
    const asked = args.parts.flatMap((p) => p.part === part && "options" in p ? [p.options] : []).find((o) => o.some((each) => on.has(key(each))));
    return [...new Set(asked ?? [])].filter((option) => !on.has(key(option)));
  });
}

/** The words on the card for the checks on the reply: what the model wrote, each choice a text of its own, and the names on a planned meal. */
export function cardTexts(block: UiBlockV1): CardTexts {
  const texts: string[] = [], labels: string[] = [], planned: string[] = [];
  const walk = (node: UiNode) => {
    if (node.type === "card") { if (node.title) texts.push(node.title); (node.children as UiNode[]).forEach(walk); }
    if (node.type === "note") texts.push(...(node.eyebrow ? [node.eyebrow] : []), node.text);
    if (node.type === "meal") planned.push(node.name, ...(node.items ?? []));
    if (node.type === "button_group") labels.push(...node.actions.map((a) => a.label));
    if (node.type === "question") { texts.push(node.ask); labels.push(...node.options); }
  };
  walk(block.root);
  // As a whole choice "Dairy free" means without dairy.
  const choices = labels.map((label) => label.replace(/^(\s*[a-z]+) (free[\s.!]*)$/i, "$1-$2"));
  // The choices are last on a card, below the question or the note that they answer.
  const last = texts.slice(-1), joined = [...texts.slice(1).map((text, i) => `${texts[i]} ${text}`), ...last.flatMap((text) => choices.map((choice) => `${text} ${choice}`))];
  return { said: [...texts, ...choices], choices, joined, planned };
}
