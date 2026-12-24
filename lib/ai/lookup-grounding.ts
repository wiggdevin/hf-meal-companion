/** Strips ungrounded numeric claims from Gemini `lookup` answers using groundingSupports. */
export type LookupSource = { uri: string; title: string | null };
export type GroundingChunk = { web?: { uri?: string | null; title?: string | null } | null };
export type GroundingSupport = {
  segment?: { partIndex?: number | null; startIndex?: number | null; endIndex?: number | null } | null;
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

/** `byte` is a UTF-8 position, because Gemini gives a segment's start and end in bytes. It may leave out a start of 0.
 *  Positions count from the start of their own part, so a later part's segment says nothing about the joined text. */
function linkedChunksFor(
  byte: number, supports: readonly GroundingSupport[], chunks: readonly GroundingChunk[],
): number[] | null {
  for (const support of supports) {
    const start = support.segment?.startIndex ?? 0;
    const end = support.segment?.endIndex;
    if (end == null || (support.segment?.partIndex ?? 0) > 0 || byte < start || byte >= end) continue;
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
    const linked = linkedChunksFor(Buffer.byteLength(text.slice(0, offset), "utf8"), supports, chunks);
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
