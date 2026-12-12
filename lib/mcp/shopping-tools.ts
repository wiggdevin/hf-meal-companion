import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import { recipeAccessEnabled } from "@/lib/server/recipe-access";
import { markShoppingItems } from "@/lib/server/shopping-rule-marks";
import { createLine, getPeriod, listPeriods, patchLine } from "@/lib/shopping/repository";
import { id, requestId, revision } from "@/lib/shopping/validation";
import type { ShoppingLine } from "@/lib/shopping/types";
import type { McpServer, ToolContext } from "./expenditure-tools";
import { tool } from "./tool";

export const SHOPPING_TOOL_SCOPES = {
  list_shopping_lists: "shopping:read", get_shopping_list: "shopping:read",
  add_shopping_item: "shopping:write", set_shopping_checked: "shopping:write",
} as const;

export function registerShoppingTools(server: McpServer, ctx: ToolContext) {
  const { admin, userId } = ctx;
  function requireAccess() {
    if (!recipeAccessEnabled(ctx.userId)) throw new HttpError(404, "shopping_unavailable");
  }
  async function marked(saved: ShoppingLine) {
    const [line] = await markShoppingItems(admin, userId, [saved]);
    return { line };
  }

  tool(server, "list_shopping_lists", "Recent saved shopping periods.", {}, async () => {
    requireAccess();
    return { periods: await listPeriods(admin, userId) };
  });
  tool(server, "get_shopping_list", "All lines, purchase windows and current rule marks.",
    { periodId: id }, async ({ periodId }) => {
      requireAccess();
      const body = await getPeriod(admin, userId, periodId);
      if (!body.readComplete) throw new HttpError(503, "incomplete_list");
      return { ...body, lines: await markShoppingItems(admin, userId, body.lines) };
    });
  tool(server, "add_shopping_item", "Add a manual line. Reuse the request UUID on retry. Check the returned rule mark.",
    { periodId: id, name: z.string().trim().min(1).max(160), requestId }, async args => {
      requireAccess();
      return marked(await createLine(admin, userId, args.periodId, {
        name: args.name, origin: "manual", category: "manual", identity: null,
        needGrams: null, confirmedStockGrams: null, buyGrams: null, packageGrams: null,
        purchaseConversionStatus: "unknown", sources: [], pinned: false, checked: false, note: null,
      }, args.requestId));
    });
  tool(server, "set_shopping_checked", "Set a line's checked state using its revision. Reuse the request UUID on retry.",
    { periodId: id, lineId: id, checked: z.boolean(), expectedRevision: revision, requestId }, async args => {
      requireAccess();
      const line = await patchLine(admin, userId, args.periodId, args.lineId,
        args.expectedRevision, args.requestId, { checked: args.checked });
      if (line.checked !== args.checked) throw new HttpError(409, "idempotency_conflict");
      return marked(line);
    });
}
