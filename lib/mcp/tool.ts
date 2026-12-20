import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import type { McpServer } from "./expenditure-tools";
export const jsonText = (value: unknown, pretty = false) =>
  [{ type: "text" as const, text: JSON.stringify(value, null, pretty ? 2 : undefined) }];
export function safeTool<Args>(run: (args: Args) => Promise<unknown>, pretty = false) {
  return async (args: Args) => {
    try {
      return { content: jsonText(await run(args), pretty) };
    } catch (error) {
      const payload = error instanceof HttpError
        ? { error: error.code, message: error.message } : { error: "unavailable" };
      return { isError: true, content: jsonText(payload) };
    }
  };
}
export function tool<S extends z.ZodRawShape>(
  server: McpServer, name: string, description: string, fields: S,
  run: (args: z.output<z.ZodObject<S>>) => Promise<unknown>,
) {
  const inputSchema = z.strictObject(fields);
  server.registerTool(name, { description, inputSchema }, async (args: unknown) => {
    const parsed = inputSchema.safeParse(args);
    if (!parsed.success) return { isError: true, content: jsonText({ error: "invalid_arguments" }) };
    return safeTool(run)(parsed.data);
  });
}
