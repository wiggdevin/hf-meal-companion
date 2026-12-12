import { z } from "zod";
import { HttpError } from "@/lib/server/auth";
import type { McpServer } from "./expenditure-tools";

/** Keep database errors off the wire. Preserve actionable, public domain errors. */
export function tool<S extends z.ZodRawShape>(
  server: McpServer, name: string, description: string, fields: S,
  run: (args: z.output<z.ZodObject<S>>) => Promise<unknown>,
) {
  const inputSchema = z.strictObject(fields);
  const content = (value: unknown) => [{ type: "text" as const, text: JSON.stringify(value) }];
  server.registerTool(name, { description, inputSchema }, async (args: unknown) => {
    const parsed = inputSchema.safeParse(args);
    if (!parsed.success) return { isError: true, content: content({ error: "invalid_arguments" }) };
    try {
      return { content: content(await run(parsed.data)) };
    } catch (error) {
      return { isError: true, content: content(error instanceof HttpError
        ? { error: error.code, message: error.message } : { error: "unavailable" }) };
    }
  });
}
