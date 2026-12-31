/**
 * The rules that a diet choice puts on the account's own food rules, and the record of which choice put them there.
 * A rule without a record is the person's own, or older than the record: nothing takes it off without asking.
 */
import type { Profile } from "@/lib/constraints-client";

type Rules = Readonly<Record<string, readonly string[]>>;
const ALLERGENS: Rules = { no_shellfish: ["shellfish"], no_eggs: ["egg"], no_soy: ["soy"], no_peanuts: ["peanut"] };
const CATEGORIES: Rules = { low_fodmap: ["onion_garlic", "beans"] };
const named = (rules: Rules, choice: string) => (Object.hasOwn(rules, choice) ? rules[choice] : []);
export const allergensOf = (choices: readonly string[]): string[] => choices.flatMap((c) => named(ALLERGENS, c));
export const categoriesOf = (choices: readonly string[]): string[] => choices.flatMap((c) => named(CATEGORIES, c));
const rulesOf = (choices: readonly string[]): string[] => [...allergensOf(choices), ...categoriesOf(choices)];

/** What a save tells the server. `ask`: not clear enough, so the rules of `off` stay and only leave the record. */
export type DietChoices = { on: string[]; off: string[]; ask?: true };
/** Each rule with the choices that need it. */
export type RuleSources = Record<string, string[]>;

/** The ones among them that stand for rules. */
export const withRules = <T extends string>(choices: readonly T[]): T[] => choices.filter((c) => rulesOf([c]).length > 0);
/** The choices that stand for rules, or null when there are none. */
export function dietChoices(on: readonly string[], off: readonly string[], ask = false): DietChoices | null {
  const now = withRules(on), gone = withRules(off);
  return now.length + gone.length === 0 ? null : { on: now, off: gone, ...(ask && gone.length > 0 ? { ask } : {}) };
}

/** A writer that does not know the record moves the revision without it. The record then says nothing. */
export function readRuleSources(stored: unknown, rev: number): RuleSources {
  const record = stored as { rev?: unknown; by?: unknown } | null | undefined;
  if (!record || record.rev !== rev || typeof record.by !== "object" || record.by === null) return {};
  return Object.fromEntries(Object.entries(record.by).filter(([, from]) =>
    Array.isArray(from) && from.length > 0 && from.every((c) => typeof c === "string")));
}

/** `gone`: the rules that nothing but the choices now off had put on the lists. */
export function settleChoices(
  was: readonly string[], next: readonly string[], sources: RuleSources, { on, off, ask }: DietChoices,
): { gone: string[]; sources: RuleSources } {
  const gone: string[] = [], kept: RuleSources = {};
  for (const rule of next) {
    const isNew = !was.includes(rule), from = !isNew && Object.hasOwn(sources, rule) ? sources[rule] : [];
    if (!isNew && from.length === 0) continue;
    const needed = [...new Set([...from.filter((c) => !off.includes(c)), ...on.filter((c) => rulesOf([c]).includes(rule))])];
    if (needed.length > 0) kept[rule] = needed;
    else if (!isNew && !ask) gone.push(rule);
  }
  return { gone, sources: kept };
}

/** Rules that still block after the choice that stands for them was turned off. */
export type RulesLeft = { profile: Profile; rev: number; rules: string[] };
export function rulesLeft(saved: Pick<RulesLeft, "profile" | "rev">, on: readonly string[], off: readonly string[]): RulesLeft | undefined {
  const needed = rulesOf(on), listed = [...saved.profile.avoid_allergens, ...saved.profile.banned_categories];
  const rules = [...new Set(rulesOf(off))].filter((rule) => listed.includes(rule) && !needed.includes(rule));
  return rules.length > 0 ? { profile: saved.profile, rev: saved.rev, rules } : undefined;
}
