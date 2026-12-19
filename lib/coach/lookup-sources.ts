import type { LookupSource, LookupToolResult } from "@/lib/coach/lookup-types";

export const MAX_SHOWN_SOURCES = 3;

export function lookupSourcesOf(result: unknown): readonly LookupSource[] {
  const r = result as Partial<Extract<LookupToolResult, { ok: true }>> | null;
  return r?.ok === true && Array.isArray(r.sources) ? r.sources : [];
}

export function appendLookupSources(text: string, sources: readonly LookupSource[]): string {
  const seen = new Set<string>();
  const shown = sources.filter((s) => (seen.has(s.uri) ? false : (seen.add(s.uri), true))).slice(0, MAX_SHOWN_SOURCES);
  if (shown.length === 0) return text;
  return `${text}\n\nSources: ${shown.map((s) => (s.title ? `${s.title} (${s.uri})` : s.uri)).join("; ")}`;
}
