import type { ToolResult } from "@/lib/coach/dispatch";

export const DELIMITER_OPEN = "<<untrusted-data>>";
export const DELIMITER_CLOSE = "<</untrusted-data>>";
export type Untrusted<T = unknown> = { untrusted: true; data: T };

// Preserve \n and \t for layout while stripping controls, bidi, zero-width, delimiters and URL schemes.
export const sanitizeText = (s: string) => String(s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
  .replace(/[\u202A-\u202E\u2066-\u2069]/g, "")
  .replace(/[\u200B-\u200D\uFEFF]/g, "")
  .replace(/<<\/?untrusted-data>>/gi, "[removed]")
  .replace(/https?:\/\//gi, "[link removed]");

export function wrapUntrusted<T>(value: T): Untrusted<T> {
  const record = value as unknown as Record<string, unknown> | null;
  return record !== null && typeof record === "object" && record.untrusted === true
    ? (value as unknown as Untrusted<T>) : { untrusted: true, data: value };
}

function withoutFoodKeys(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(withoutFoodKeys);
  if (payload === null || typeof payload !== "object") return payload;
  return Object.fromEntries(Object.entries(payload as Record<string, unknown>)
    .filter(([key]) => key !== "foodKey").map(([key, value]) => [key, withoutFoodKeys(value)]));
}

export const renderDataBlock = (kind: string, label: string, payload: unknown) =>
  `${DELIMITER_OPEN}\n${sanitizeText(kind)}: ${sanitizeText(label)}\n${sanitizeText(JSON.stringify(payload ?? null))}\n${DELIMITER_CLOSE}\n`;

export const renderToolResult = (r: ToolResult) =>
  renderDataBlock("tool", r.name, withoutFoodKeys(r.ok ? r.data.data : { error: r.error }));
