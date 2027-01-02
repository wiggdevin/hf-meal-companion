/** Zod -> JSON Schema conversion for OpenRouter (plain) and Gemini (nullable collapse, strict keyword refusals). */
import { z } from "zod";

const REFUSED = [
  "oneOf", "allOf", "not", "$ref", "$defs", "definitions", "patternProperties",
  "exclusiveMinimum", "exclusiveMaximum", "const",
];
type Node = Record<string, unknown>;
const isNullBranch = (node: unknown) =>
  typeof node === "object" && node !== null && (node as Node).type === "null" && Object.keys(node as Node).length === 1;
function nullableOf(node: Node): Node | null {
  if (Array.isArray(node.anyOf) && node.anyOf.length === 2) {
    const nullAt = node.anyOf.findIndex(isNullBranch);
    const other = nullAt < 0 ? null : node.anyOf[1 - nullAt];
    if (other && typeof other === "object") {
      const rest = { ...node };
      delete rest.anyOf;
      return { ...(other as Node), ...rest, nullable: true };
    }
  }
  if (Array.isArray(node.type) && node.type.length === 2 && node.type.includes("null")) {
    const other = node.type.find((t) => t !== "null");
    if (typeof other === "string") return { ...node, type: other, nullable: true };
  }
  return null;
}

/** `describeLimits`: list and text limits go out as words. Gemini counts every enforced limit towards a
 *  state budget and refuses the whole request past it (#313). The caller's Zod schema still checks each one. */
export type GeminiSchemaOptions = { describeLimits?: boolean };

function walk(node: unknown, path: string, opts: GeminiSchemaOptions): unknown {
  if (Array.isArray(node)) return node.map((child, i) => walk(child, `${path}[${i}]`, opts));
  if (typeof node !== "object" || node === null) return node;
  const collapsed = nullableOf(node as Node) ?? (node as Node);
  for (const key of REFUSED) {
    if (key in collapsed) throw new Error(`unsupported JSON Schema keyword '${key}' at ${path}`);
  }
  if ("anyOf" in collapsed) throw new Error(`unsupported JSON Schema keyword 'anyOf' at ${path}`);
  if (Array.isArray(collapsed.type)) throw new Error(`unsupported JSON Schema keyword 'type' at ${path}`);
  if ("additionalProperties" in collapsed && collapsed.additionalProperties !== false) {
    throw new Error(`unsupported JSON Schema keyword 'additionalProperties' at ${path}`);
  }
  const out: Node = {};
  for (const [key, value] of Object.entries(collapsed)) {
    // Strip inclusive numeric bounds to stay under Gemini's schema complexity budget; Zod validates post-parse.
    if (key === "additionalProperties" || key === "minimum" || key === "maximum") continue;
    if (opts.describeLimits && (key === "maxItems" || key === "maxLength")) continue;
    out[key] = key === "properties"
      ? Object.fromEntries(Object.entries(value as Node).map(([name, child]) => [name, walk(child, `${path}.properties.${name}`, opts)]))
      : walk(value, `${path}.${key}`, opts);
  }
  if (opts.describeLimits) describeLimits(collapsed, out);
  return out;
}

function describeLimits(source: Node, out: Node) {
  const limit = typeof source.maxItems === "number" ? `At most ${source.maxItems} items.`
    : typeof source.maxLength === "number" ? `At most ${source.maxLength} characters.` : null;
  if (limit) out.description = [source.description, limit].filter(Boolean).join(" ");
}

// OpenRouter needs JSON Schema (including additionalProperties and nullable unions),
// even when Gemini serves it. Only loosen the generation hints, never the reply parser.
function compactGeminiNode({ jsonSchema }: { jsonSchema: Node }) {
  describeLimits(jsonSchema, jsonSchema);
  delete jsonSchema.maxItems;
  delete jsonSchema.maxLength;
  if (typeof jsonSchema.minimum === "number" && typeof jsonSchema.maximum === "number") {
    const range = `Between ${jsonSchema.minimum} and ${jsonSchema.maximum} inclusive.`;
    jsonSchema.description = [jsonSchema.description, range].filter(Boolean).join(" ");
  }
  delete jsonSchema.minimum;
  delete jsonSchema.maximum;
}

function lowerRoot(schema: z.ZodType): z.ZodType {
  const piped = schema as unknown as { in?: unknown };
  return piped.in instanceof z.ZodType ? piped.in : schema;
}

export function toPlainJsonSchema(schema: z.ZodType, opts: GeminiSchemaOptions = {}): Record<string, unknown> {
  const json = z.toJSONSchema(lowerRoot(schema), { reused: "inline", override: opts.describeLimits ? compactGeminiNode : undefined }) as Node;
  delete json.$schema;
  return json as Record<string, unknown>;
}
export const toGeminiSchema = (schema: z.ZodType, opts: GeminiSchemaOptions = {}): Record<string, unknown> =>
  walk(toPlainJsonSchema(schema), "$", opts) as Record<string, unknown>;
export const assertSupported = (schema: z.ZodType): void => { toGeminiSchema(schema); };

export function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  return trimmed.startsWith("```") ? trimmed.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim() : trimmed;
}
