/** User-scoped MCP coach tools (read constraints/messages, CAS-update constraints). */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { sourceIn, wordsOf } from "@/lib/coach/source";
import { constraintsPutSchema } from "@/lib/coach/types";
import { HttpError } from "@/lib/server/auth";
import { getProfile, putProfile } from "@/lib/server/constraints";
import { recomputeAfterHoldChange } from "@/lib/server/target-recompute";
import type { McpServer } from "./expenditure-tools";
import { jsonText, tool } from "./tool";
export const COACH_TOOL_SCOPES = {
  get_constraints: "read", list_coach_messages: "read", set_constraints: "constraints:write",
} as const satisfies Record<"get_constraints" | "list_coach_messages", "read">
  & Record<"set_constraints", "constraints:write">;
export const MESSAGES_FROM_FLOOR = "1970-01-01T00:00:00.000Z";
type Content = { isError?: boolean; content: { type: "text"; text: string }[] };
export type McpServerLike = {
  registerTool(
    name: string, config: { title?: string; description: string; inputSchema: z.ZodType },
    handler: (args: never) => Promise<Content>,
  ): void;
};
const constraintsPutFields = (constraintsPutSchema as unknown as z.ZodObject<z.ZodRawShape>).shape;
const json = (v: unknown): Content => ({ content: jsonText(v, true) });
export function registerCoachTools(server: McpServerLike, ctx: { userId: string; admin: SupabaseClient }): void {
  server.registerTool("get_constraints", {
    title: "Read your constraint profile",
    description: "Avoided allergens, banned categories, avoided food ids, conditions, and notes with current rev.",
    inputSchema: z.object({}),
  }, async () => json(await getProfile(ctx.admin, ctx.userId)));
  tool(server as unknown as McpServer, "set_constraints",
    "Compare-and-swap on baseRev for this account's rules.", constraintsPutFields, async (args) => {
      const parsed = constraintsPutSchema.safeParse(args);
      if (!parsed.success) throw new HttpError(400, "invalid_arguments", "Invalid constraints.");
      const result = await putProfile(ctx.admin, ctx.userId, parsed.data);
      if (result.status === "ok" && parsed.data.conditions !== undefined) {
        await recomputeAfterHoldChange(ctx.admin, ctx.userId, "mcp set_constraints");
      }
      return result;
    });
  server.registerTool("list_coach_messages", {
    title: "Read coach turns",
    description: "Latest coach messages (default 50), newest last; optional threadId or sinceIso window. "
      + "`askedAbout` is the recipe or post that a question was about; the user did not write it.",
    inputSchema: z.object({
      threadId: z.uuid().optional(), sinceIso: z.iso.datetime({ offset: true }).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
  }, async (args: never) => {
    const a = args as { threadId?: string; sinceIso?: string; limit?: number };
    let query = ctx.admin.from("coach_messages")
      // A deleted chat keeps its rows. It is gone in the app, so it is gone here too.
      .select("id, thread_id, role, content, seq, deflected, created_at, coach_threads!inner(id)")
      .eq("user_id", ctx.userId).is("coach_threads.deleted_at", null);
    if (a.threadId) query = query.eq("thread_id", a.threadId);
    const fromSince = a.sinceIso !== undefined;
    const { data, error } = await query
      .gte("created_at", a.sinceIso ?? MESSAGES_FROM_FLOOR)
      .order("created_at", { ascending: fromSince })
      .order("seq", { ascending: fromSince })
      .limit(a.limit ?? 50);
    if (error) return json({ error: "could not read coach messages" });
    const rows = (data ?? []).map(({ coach_threads: _thread, ...row }) => {
      const askedAbout = row.role === "user" ? sourceIn(row.content) : null;
      return askedAbout ? { ...row, content: wordsOf(row), askedAbout } : row;
    });
    return json(fromSince ? rows : [...rows].reverse());
  });
}
