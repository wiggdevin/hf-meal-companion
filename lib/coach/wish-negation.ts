// Splits negated food phrases out of a meal wish ("salmon, no banana", "dairy-free").
const NEGATED_RUN = /\b(?:(?:don['’]?t|do not|not)(?:\s+(?:want|eat|like|need|add|use|include|put|give me))?|no|without|minus|except|nothing with|hold the|skip the|leave out(?: the)?|avoid)\s+([a-z][a-z\s-]*?)(?=$|[.,;!?)]|\s+(?:with|but|please|thanks|thank you|instead)\b)/gi;
const FILLER = new Set(["a", "an", "the", "any", "some", "more", "or", "and", "nor", "too", "much", "of"]);
const COMPOUND_HEADS = new Set(["berry"]);

export type SplitWish = { positive: string; negated: string[] };

export function splitWish(wish: string | null | undefined): SplitWish {
  const negated = new Set<string>();
  const keep = (run: string) => {
    for (const w of run.split(/[\s-]+/)) if (w.length > 2 && !FILLER.has(w)) negated.add(w);
  };
  const positive = (wish ?? "").toLowerCase()
    .replace(NEGATED_RUN, (_m, run: string) => { keep(run); return " "; })
    .replace(/\b([a-z]+)-free\b/gi, (_m, word: string) => { keep(word); return " "; })
    .replace(/\s+/g, " ").trim();
  return { positive, negated: [...negated] };
}

export function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.length > 4 && /[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|x|z|ss|[^aeiou]o)es$/.test(word)) return word.slice(0, -2);
  return word.replace(/(?<![su])s$/, "");
}

export function refusedBy(name: string, negated: readonly string[]): boolean {
  if (!negated.length) return false;
  const words = name.toLowerCase().split(/[^a-z]+/).filter(Boolean).map(stem);
  return negated.map(stem).some((w) => words.some((own) => own === w || (COMPOUND_HEADS.has(w) && own.endsWith(w))));
}
