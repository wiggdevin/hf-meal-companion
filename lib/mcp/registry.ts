import type { TokenScope } from "./scopes";
import { COACH_TOOL_SCOPES, registerCoachTools, type McpServerLike } from "./coach-tools";
import { EXPENDITURE_TOOL_SCOPES, registerExpenditureTools, type McpServer, type ToolContext }
  from "./expenditure-tools";
import { HEALTH_TOOL_SCOPES, registerHealthTools } from "./health-tools";
import { registerMealsTools, MEALS_TOOL_SCOPES } from "./meals-tools";
import { registerFoodsTools, FOODS_TOOL_SCOPES } from "./foods-tools";
import { registerShoppingTools, SHOPPING_TOOL_SCOPES } from "./shopping-tools";

export const TOOL_SCOPES = {
  ...HEALTH_TOOL_SCOPES, ...EXPENDITURE_TOOL_SCOPES, ...COACH_TOOL_SCOPES,
  ...MEALS_TOOL_SCOPES, ...FOODS_TOOL_SCOPES, ...SHOPPING_TOOL_SCOPES,
} as const satisfies Record<string, TokenScope>;

export function registerTools(server: McpServer, ctx: ToolContext) {
  registerHealthTools(server, ctx);
  registerExpenditureTools(server, ctx);
  registerCoachTools(server as unknown as McpServerLike, ctx);
  registerMealsTools(server, ctx);
  registerFoodsTools(server, ctx);
  registerShoppingTools(server, ctx);
}
