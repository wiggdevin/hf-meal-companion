// save_recipe: saves a grounded meal as a reusable recipe; Undo deletes it.
import { z } from "zod";
import { actionItem, groundedActionItemSchema, groundedBaseSchema, type GroundedActionItem, type GroundedBase } from "@/lib/coach/actions/fields";
import { itemLine } from "@/lib/coach/actions/copy";
import { act, clarify, flagged, groundItems } from "@/lib/coach/actions/ground-kit";
import type { ActionSpec } from "@/lib/coach/actions/spec";

const input = z.object({ kind: z.literal("save_recipe"), name: z.string().min(1).max(80), items: z.array(actionItem).min(1).max(12) });
export const saveRecipe: ActionSpec<{
  kind: "save_recipe"; input: z.infer<typeof input>;
  action: GroundedBase & { kind: "save_recipe"; name: string; items: GroundedActionItem[]; refusals?: string[] };
  token: { kind: "save_recipe"; recipeId: string; rev: number };
}> = {
  kind: "save_recipe", input, wire: { named: ["name", "items"] },
  replay: z.object({
    ...groundedBaseSchema, kind: z.literal("save_recipe"), name: z.string().min(1).max(80),
    items: z.array(groundedActionItemSchema).min(1).max(12), refusals: z.array(z.string().min(1).max(240)).max(12).optional(),
  }),
  ground: async (value, kit) => {
    const grounded = await groundItems(kit, value.items);
    return "missing" in grounded ? clarify(...grounded.missing)
      : act((actionId) => ({ ...value, actionId, flagged: flagged(grounded.items), items: grounded.items }));
  },
  history: (a) => ` "${a.name}" → ${a.items.map(itemLine).join(", ")}`,
  prompt: { rank: 110, lines: ["  save_recipe { name, items } — save a meal you can log again."] },
  card: { title: (a) => `Saved the recipe "${a.name}"`, lines: (a) => a.items, macroItems: (a) => a.items },
};
