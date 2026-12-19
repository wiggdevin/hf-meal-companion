/** Strips ungrounded numeric claims from Gemini `lookup` answers using groundingSupports. */
export type LookupSource = { uri: string; title: string | null };
export type GroundingChunk = { web?: { uri?: string | null; title?: string | null } | null };
export type GroundingSupport = {
  segment?: { startIndex?: number | null; endIndex?: number | null } | null;
  groundingChunkIndices?: readonly number[] | null;
};
export type GroundingMetadata = {
  groundingChunks?: readonly GroundingChunk[] | null;
  groundingSupports?: readonly GroundingSupport[] | null;
  webSearchQueries?: readonly string[] | null;
} | null | undefined;
export type FilteredLookupAnswer = { text: string; sources: readonly LookupSource[]; webSearchQueries: number };
export const REDACTED = "[unconfirmed]";
const NUMBER = /\d[\d,]*(?:\.\d+)?\s?(?:kcal|cal|calories|k?j|joules?|g|kg|mg|mcg|µg|%|percent)?/gi;
function linkOf(chunks: readonly GroundingChunk[], i: number): LookupSource | null {
  const web = chunks[i]?.web;
  return typeof web?.uri === "string" && web.uri.length > 0 ? { uri: web.uri, title: web.title ?? null } : null;
}

function linkedChunksFor(
  index: number, supports: readonly GroundingSupport[], chunks: readonly GroundingChunk[],
): number[] | null {
  for (const support of supports) {
    const start = support.segment?.startIndex;
    const end = support.segment?.endIndex;
    if (start == null || end == null || index < start || index >= end) continue;
    const linked = (support.groundingChunkIndices ?? []).filter((i) => linkOf(chunks, i) !== null);
    if (linked.length > 0) return linked;
  }
  return null;
}

export function filterGroundedAnswer(text: string, metadata: GroundingMetadata): FilteredLookupAnswer {
  const supports = metadata?.groundingSupports ?? [];
  const chunks = metadata?.groundingChunks ?? [];
  const kept = new Set<number>();
  const filtered = text.replace(NUMBER, (match, offset: number) => {
    const linked = linkedChunksFor(offset, supports, chunks);
    if (!linked) return REDACTED;
    for (const i of linked) kept.add(i);
    return match;
  });
  const seen = new Set<string>();
  const sources = [...kept].sort((a, b) => a - b)
    .map((i) => linkOf(chunks, i))
    .filter((link): link is LookupSource => {
      if (link === null || seen.has(link.uri)) return false;
      seen.add(link.uri);
      return true;
    });
  return { text: filtered, sources, webSearchQueries: metadata?.webSearchQueries?.length ?? 0 };
}
