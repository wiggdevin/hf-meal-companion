// Pure synonym-based dietary-profile candidate detector using indexOf + word boundaries (no regex fan-out).
import { PROFILE_SYNONYMS } from "@/lib/coach/profile-synonyms.generated";

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const isWordChar = (ch: string | undefined) => ch !== undefined && /[a-z0-9'-]/.test(ch);

function containsPhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  for (let from = 0; ; from += 1) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;
    if (!isWordChar(haystack[at - 1]) && !isWordChar(haystack[at + needle.length])) return true;
    from = at;
  }
}

const NORMALIZED_PROFILES = PROFILE_SYNONYMS.map((p) => ({
  id: p.id, synonyms: p.synonyms.map(normalize).filter(Boolean),
}));

export function detectProfileCandidates(text: string): string[] {
  const haystack = ` ${normalize(text)} `;
  if (!haystack.trim()) return [];
  return NORMALIZED_PROFILES.filter((p) => p.synonyms.some((s) => containsPhrase(haystack, s))).map((p) => p.id);
}
