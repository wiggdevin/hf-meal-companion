/** Catalog search query parsing, synonym mirror, query classification, and category discovery terms. */
import { CATEGORY_LABELS, type RuleLabel } from "@/lib/reference";

export const PREP_STATES = ["raw", "cooked", "roasted", "grilled", "fried", "boiled", "baked", "unknown"] as const;
export type PrepState = (typeof PREP_STATES)[number];
export const PREP_WORDS: readonly PrepState[] = ["raw", "cooked", "roasted", "grilled", "fried", "boiled", "baked"];
export type ParsedQuery = { raw: string; brand: string | null; prep: PrepState | null };
export const FOOD_DISCOVERY_MAX_TERMS = 6;

const BRAND_FIELD = /\bbrand:\s*(?:"([^"]+)"|(\S+))\s*$/i, QUOTED = /"([^"]+)"/;
const CAPITALISED = /^[A-ZÀ-Þ][\w'&.À-ɏ-]*$/, PREP_PREFIX = /^(?:raw|uncooked)\s+/;
export const normalizeBrand = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function liftBrand(text: string): { rest: string; brand: string | null } {
  const field = text.match(BRAND_FIELD);
  if (field) return { rest: text.slice(0, field.index ?? 0).trim(), brand: (field[1] ?? field[2] ?? "").trim() || null };
  const quoted = text.match(QUOTED);
  if (!quoted) return { rest: text, brand: null };
  const at = quoted.index ?? 0;
  return { rest: `${text.slice(0, at)} ${text.slice(at + quoted[0].length)}`.replace(/\s+/g, " ").trim(), brand: quoted[1].trim() || null };
}
function liftPrep(text: string): { rest: string; prep: PrepState | null } {
  const words = text.split(" ").filter(Boolean), bare = (w: string) => w.toLowerCase().replace(/[^a-z]/g, "");
  const at = words.findIndex((w) => (PREP_WORDS as readonly string[]).includes(bare(w)));
  if (at < 0) return { rest: text, prep: null };
  const prep = bare(words[at]) as PrepState;
  words.splice(at, 1);
  return { rest: words.join(" ").trim(), prep };
}
export function parseQuery(input: string): ParsedQuery {
  const original = (input ?? "").replace(/\s+/g, " ").trim();
  const { rest: afterBrand, brand } = liftBrand(original), { rest, prep } = liftPrep(afterBrand);
  return { raw: rest.length > 0 ? rest : original, brand, prep };
}
export function expandQuery(q: string, synonyms: Map<string, string>): string {
  const tokens = normalizeBrand(q ?? "").split(" ").filter(Boolean), out: string[] = [];
  for (let i = 0; i < tokens.length;) {
    const pair = i + 1 < tokens.length ? synonyms.get(`${tokens[i]} ${tokens[i + 1]}`) : undefined;
    if (pair !== undefined) { out.push(pair); i += 2; continue; }
    out.push(synonyms.get(tokens[i]) ?? tokens[i]);
    i += 1;
  }
  return out.join(" ");
}
export function classifyQuery(q: ParsedQuery): "branded" | "generic" {
  if (q.brand !== null) return "branded";
  const tokens = q.raw.split(" ").filter(Boolean), caps = tokens.map((t) => CAPITALISED.test(t));
  if (tokens.length < 2 || caps.every(Boolean)) return "generic";
  let run = 0, best = 0;
  for (const c of caps) { run = c ? run + 1 : 0; if (run > best) best = run; }
  return best >= 2 ? "branded" : "generic";
}
const CATEGORY_ALIASES = (Object.entries(CATEGORY_LABELS) as [string, RuleLabel][]).map(([key, rule]) => {
  const names = [key.replace(/_/g, " "), normalizeBrand(rule.label)];
  return {
    names: new Set([...names, ...names.map((n) => n.replace(PREP_PREFIX, ""))]),
    foods: normalizeBrand(rule.help).replace(/\.$/, "").split(/,\s*|\s+and\s+/).map((i) => i.replace(PREP_PREFIX, "").trim()).filter(Boolean),
  };
});
export function foodDiscoveryTerms(value: string): readonly string[] {
  const phrase = normalizeBrand(value ?? "");
  return phrase ? [...new Set([phrase, ...CATEGORY_ALIASES.filter((c) => c.names.has(phrase)).flatMap((c) => c.foods)])].slice(0, FOOD_DISCOVERY_MAX_TERMS) : [];
}
