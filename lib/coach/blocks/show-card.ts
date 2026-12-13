/**
 * Generative cards (2026-12-09): the coach's `show_card` tool. The model picks the parts and their
 * order; this module fills every number from the account's own day (CoachContext), so a card can
 * never carry a figure the model made up. A part with nothing true to show is dropped, and a card
 * with no part left is no card. Buttons only send their label back as the next message, like
 * quick_replies: a card never applies anything on its own.
 *
 * Pure. No I/O.
 */
import { z } from "zod";
import { SLOT_IDS } from "@/lib/coach/types";
import { UI_NUTRIENTS, uiBlockV1Schema, type UiBlockV1, type UiNode } from "@/lib/coach/ui-blocks";
import type { Macros } from "@/lib/types";

/**
 * The slice of the coach's day this card reads (lib/server/coach-context.ts `CoachContext`), kept
 * structural so the tool registry never imports server code (tests/foods/pairing-import-graph.test.ts).
 */
export type CardContext = { date: string; day: {
  targets: Macros | null; consumed: Macros; consumedPartial: boolean; nutritionUnchecked?: true;
  slots: readonly { slot: string; label: string; title: string; time: string;
    state: "empty" | "eaten" | "pending"; items: readonly string[]; prepAllowed?: boolean; totals: Macros }[];
} };

const URL = /(?:https?:\/\/|www\.)/i;
/** Control, zero-width and bidi-override characters: never shown, never scanned around. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** A card's own words carry no figure: every number on a card comes from code (review s1 #1). */
const DIGIT = /\d/;

export const showCardArgsSchema = z.object({
  title: z.string().max(60).optional(),
  parts: z.array(z.discriminatedUnion("part", [
    z.object({ part: z.literal("progress"), nutrients: z.array(z.enum(UI_NUTRIENTS)).min(1).max(4).optional() }),
    z.object({ part: z.literal("meal"), slot: z.enum(SLOT_IDS), view: z.enum(["plate", "prep"]).optional() }),
    z.object({ part: z.literal("note"), eyebrow: z.string().max(40).optional(), text: z.string().min(1).max(280) }),
    z.object({ part: z.literal("replies"), options: z.array(z.string().min(1).max(160)).min(1).max(3) }),
  ])).min(1).max(5),
});
export type ShowCardArgs = z.infer<typeof showCardArgsSchema>;
type Part = ShowCardArgs["parts"][number];

/** One line of model text, or null: whitespace collapsed, no links, cut to `max` characters. */
function clean(value: string | undefined, max: number, digits = true): string | null {
  const collapsed = (value ?? "").replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  if (!collapsed || URL.test(collapsed) || (!digits && DIGIT.test(collapsed))) return null;
  // Cut by code point, then to the schema's UTF-16 length, so an emoji never splits or overflows.
  const points = Array.from(collapsed).slice(0, max);
  while (points.join("").length > max) points.pop();
  return points.join("").trim() || null;
}

/** "8:00" / "13:30" -> "8:00 AM" / "1:30 PM". */
function clock(time: string): string {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

/** "2026-12-08" -> "Tue, Dec 8". */
function dayLabel(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US",
    { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function partNode(part: Part, context: CardContext | null, index: number): UiNode | null {
  switch (part.part) {
    case "progress": {
      const targets = context?.day.targets;
      // A partly measured or unchecked day would understate the bars: show none rather than a wrong one.
      if (!context || !targets || context.day.consumedPartial || context.day.nutritionUnchecked) return null;
      const nutrients = [...new Set(part.nutrients ?? UI_NUTRIENTS)];
      const items = nutrients.flatMap((nutrient) => targets[nutrient] > 0
        ? [{ nutrient, value: Math.max(0, context.day.consumed[nutrient]), target: targets[nutrient] }] : []);
      return items.length > 0 ? { type: "progress", items } : null;
    }
    case "meal": {
      const slot = context?.day.slots.find((row) => row.slot === part.slot);
      // A planned meal only: an eaten slot's own numbers can read 0 when its log carries them (review s1 #5).
      if (!slot || slot.state !== "pending" || slot.totals.kcal <= 0 || slot.prepAllowed !== true) return null;
      return {
        type: "meal", view: part.view ?? "plate",
        eyebrow: `${slot.label} · ${clock(slot.time)}`.slice(0, 40), name: slot.title.slice(0, 160),
        kcal: slot.totals.kcal, protein: slot.totals.protein, carbs: slot.totals.carbs, fat: slot.totals.fat,
        // "120 g Chicken breast - 198 kcal 37P 0C 4F" -> "120 g Chicken breast" (the panel has the numbers).
        ...(slot.items.length > 8 ? { partialItems: true as const } : {}),
        items: slot.items.slice(0, 8).map((line) => line.split(" - ")[0].slice(0, 120)).filter(Boolean),
      };
    }
    case "note": {
      const text = clean(part.text, 280, false);
      if (!text) return null;
      const eyebrow = clean(part.eyebrow, 40, false);
      return eyebrow ? { type: "note", eyebrow, text } : { type: "note", text };
    }
    case "replies": {
      const seen = new Set<string>();
      const labels = part.options.flatMap((raw) => {
        const label = clean(raw, 40);
        const key = label?.toLocaleLowerCase("en-US");
        if (!label || !key || seen.has(key)) return [];
        seen.add(key);
        return [label];
      });
      return labels.length > 0 ? {
        type: "button_group",
        actions: labels.map((label, i) => ({ id: `r${index}-${i}`, label, variant: i === 0 ? "primary" : "outline" })),
      } : null;
    }
  }
}

/** The card, or null when no part survives or it would not pass `uiBlockV1Schema`. */
export function hydrateShowCard(
  id: string, args: ShowCardArgs, context: CardContext | null, today?: string,
): UiBlockV1 | null {
  // One button row per card, and it goes last, under what it answers.
  const parts = [...args.parts.filter((part) => part.part !== "replies"),
    ...args.parts.filter((part) => part.part === "replies").slice(0, 1)];
  const children = parts.flatMap((part, index) => {
    const node = partNode(part, context, index);
    return node ? [node] : [];
  });
  if (children.length === 0) return null;
  // Another day's numbers say which day they are (review s1 #6).
  if (context && today && context.date !== today && children.some((node) => node.type === "progress" || node.type === "meal")) {
    children.unshift({ type: "text", variant: "eyebrow", text: dayLabel(context.date) });
  }
  const title = clean(args.title, 60, false);
  const parsed = uiBlockV1Schema.safeParse({
    kind: "ui", v: 1, id, root: { type: "card", ...(title ? { title } : {}), children },
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Every word on a show_card that is not app copy: its title, notes, button labels and the planned
 * meals' names and foods. lib/server/coach-turn/reply.ts runs them through the same food-rule scan
 * as the reply and drops the card when they fail (review s1 #1, #2).
 */
export function cardWords(block: UiBlockV1): string {
  const words: string[] = [];
  const walk = (node: UiNode) => {
    if (node.type === "card") { if (node.title) words.push(node.title); (node.children as UiNode[]).forEach(walk); }
    if (node.type === "note") words.push(...(node.eyebrow ? [node.eyebrow] : []), node.text);
    if (node.type === "meal") words.push(node.name, ...(node.items ?? []));
    if (node.type === "button_group") words.push(...node.actions.map((action) => action.label));
  };
  walk(block.root);
  return words.join("\n");
}
