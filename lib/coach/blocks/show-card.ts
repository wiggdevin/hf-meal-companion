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
export type CardContext = { day: {
  targets: Macros | null; consumed: Macros; consumedPartial: boolean; nutritionUnchecked?: true;
  slots: readonly { slot: string; label: string; title: string; time: string;
    state: "empty" | "eaten" | "pending"; items: readonly string[]; totals: Macros }[];
} };

const URL = /(?:https?:\/\/|www\.)/i;

export const showCardArgsSchema = z.object({
  title: z.string().max(60).optional(),
  parts: z.array(z.discriminatedUnion("part", [
    z.object({ part: z.literal("progress"), nutrients: z.array(z.enum(UI_NUTRIENTS)).min(1).max(4).optional() }),
    z.object({ part: z.literal("meal"), slot: z.enum(SLOT_IDS) }),
    z.object({ part: z.literal("note"), eyebrow: z.string().max(40).optional(), text: z.string().min(1).max(280) }),
    z.object({ part: z.literal("replies"), options: z.array(z.string().min(1).max(160)).min(1).max(3) }),
  ])).min(1).max(5),
});
export type ShowCardArgs = z.infer<typeof showCardArgsSchema>;
type Part = ShowCardArgs["parts"][number];

/** One line of model text, or null: whitespace collapsed, no links, cut to `max` characters. */
function clean(value: string | undefined, max: number): string | null {
  const collapsed = (value ?? "").replace(/\s+/g, " ").trim();
  if (!collapsed || URL.test(collapsed)) return null;
  return Array.from(collapsed).slice(0, max).join("").trim() || null;
}

/** "8:00" / "13:30" -> "8:00 AM" / "1:30 PM". */
function clock(time: string): string {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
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
      if (!slot || slot.state === "empty") return null;
      const status = slot.state === "eaten" ? "Eaten" : slot.label;
      return {
        type: "meal", eyebrow: `${status} · ${clock(slot.time)}`.slice(0, 40), name: slot.title.slice(0, 160),
        kcal: slot.totals.kcal, protein: slot.totals.protein, carbs: slot.totals.carbs, fat: slot.totals.fat,
        // "120 g Chicken breast - 198 kcal 37P 0C 4F" -> "120 g Chicken breast" (the panel has the numbers).
        items: slot.items.slice(0, 8).map((line) => line.split(" - ")[0].slice(0, 120)).filter(Boolean),
      };
    }
    case "note": {
      const text = clean(part.text, 280);
      if (!text) return null;
      const eyebrow = clean(part.eyebrow, 40);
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
export function hydrateShowCard(id: string, args: ShowCardArgs, context: CardContext | null): UiBlockV1 | null {
  // One button row per card, and it goes last, under what it answers.
  const parts = [...args.parts.filter((part) => part.part !== "replies"),
    ...args.parts.filter((part) => part.part === "replies").slice(0, 1)];
  const children = parts.flatMap((part, index) => {
    const node = partNode(part, context, index);
    return node ? [node] : [];
  });
  if (children.length === 0) return null;
  const title = clean(args.title, 60);
  const parsed = uiBlockV1Schema.safeParse({
    kind: "ui", v: 1, id, root: { type: "card", ...(title ? { title } : {}), children },
  });
  return parsed.success ? parsed.data : null;
}
