/**
 * The allergen rule table lib/policy/allergens.ts judges evidence with: keywords, aliases and the
 * evidence keys. Split out of allergens.ts (2026-12-08) to keep it under its size cap
 * (tests/speed/file-size.test.ts); allergens.ts re-exports every name here. Pure. No I/O.
 */
import type { Facet } from "@/lib/foods/facet-vocabulary";

export type AllergenRule = {
  label: string;
  /** One of the nine allergens US law requires on labels, with nothing outside them. */
  major: boolean;
  /** Whole-word ingredient forms. */
  keywords: readonly string[];
  /** Jev facets that once escalated it; W2a: read only by scripts/allergen-evidence-repair.ts. */
  facets: readonly Facet[];
  /** Phrases that contain a keyword but not the allergen ("cocoa butter"), removed first. */
  exclusions?: readonly string[];
};

/**
 * The account allergen keys (lib/reference.ts) plus the FALCPA names a rule may use. `gluten`
 * covers barley and rye, and `shellfish` covers molluscs, which US labels need not declare, so
 * neither can be cleared by silence (R1).
 */
export const ALLERGEN_RULES: Readonly<Record<string, AllergenRule>> = {
  dairy: { label: "dairy", major: true, facets: ["contains_dairy"], keywords: [
    "dairy", "milk", "milks", "cheese", "cheeses", "butter", "buttermilk", "cream", "whey", "casein",
    "caseinate", "caseinates", "butterfat", "yogurt", "yoghurt", "lactose", "ghee", "kefir",
    "curd", "curds", "lactalbumin", "lactoglobulin", "paneer", "ricotta", "mozzarella",
    "parmesan", "cheddar", "milkfat", "feta", "burrata", "brie", "gouda", "mascarpone"], exclusions: [
    "cocoa butter", "cacao butter", "shea butter", "peanut butter", "nut butter",
    "almond butter", "cashew butter", "seed butter", "sesame butter", "apple butter",
    "cream of tartar", "coconut milk", "coconut cream", "almond milk", "oat milk", "soy milk",
    "soya milk", "rice milk", "cashew milk", "milk thistle", "butternut", "cream of wheat",
    "cream of rice"] },
  egg: { label: "egg", major: true, facets: ["contains_egg"], keywords: [
    "egg", "eggs", "albumen", "albumin", "ovalbumin", "lysozyme", "mayonnaise", "meringue",
    "yolk", "yolks"] },
  soy: { label: "soy", major: true, facets: ["contains_soy"], keywords: [
    "soy", "soya", "soybean", "soybeans", "tofu", "edamame", "tempeh", "miso", "tamari",
    "shoyu", "soymilk"] },
  // sol BLOCK (r5): "cacahuate"/"cacahuete" are the ordinary Spanish words for peanut — common on
  // real bilingual and Latin American labels. Recognizing the word directly here means a keyword
  // scan catches it regardless of what lib/policy/label-completeness.ts's lexicon does or does
  // not resolve that item's OTHER words to.
  peanut: { label: "peanut", major: true, facets: ["contains_peanut"], keywords: [
    "peanut", "peanuts", "groundnut", "groundnuts", "arachis", "cacahuate", "cacahuates",
    "cacahuete", "cacahuetes"] },
  "tree-nut": { label: "tree nuts", major: true, facets: ["contains_tree_nut"], keywords: [
    "almond", "almonds", "cashew", "cashews", "walnut", "walnuts", "pecan", "pecans",
    "pistachio", "pistachios", "hazelnut", "hazelnuts", "macadamia", "macadamias",
    "brazil nut", "brazil nuts", "pine nut", "pine nuts", "praline", "marzipan", "nut", "nuts",
    "filbert", "filberts", "chestnut", "chestnuts", "almondmilk"], exclusions: [
    "nutmeg", "butternut", "coconut", "doughnut", "donut", "peanut", "peanuts", "nut-free",
    "tiger nut", "tiger nuts", "water chestnut", "water chestnuts"] },
  // finding #9 (superseded, review round 2, sol/FIX): fish_seafood's own rubric reads "true" for
  // shellfish too (facet-questions.ts — its "true" criteria literally lists shellfish as one of
  // the qualifying ingredients), so finding #9 suppressed the `fish` escalation whenever the more
  // specific `shellfish` facet was ALSO present, reasoning a shellfish-only food should not read
  // "Contains fish". That suppression could not tell a shellfish-only food apart from a food that
  // genuinely contains BOTH finfish and shellfish — the facets alone carry no such signal — so it
  // silently read a real fish-and-shellfish food as no_evidence for fish, leaving a fish-allergic
  // account with "unverified" (a soft "Check the label" mark) instead of the blocked `listed` R1
  // requires when no ingredient text is available to settle it. Jev only ever escalates and never
  // clears a food (§5), so between "may over-flag a shellfish-only food" and "may silently miss a
  // real fish ingredient", this now takes the escalation.
  fish: { label: "fish", major: true, facets: ["fish_seafood"],
    keywords: [
    "fish", "anchovy", "anchovies", "salmon", "tuna", "cod", "haddock", "pollock", "tilapia",
    "sardine", "sardines", "mackerel", "trout", "halibut", "bass", "herring", "catfish",
    "swordfish", "snapper", "flounder", "sole", "worcestershire"] },
  sesame: { label: "sesame", major: true, facets: ["contains_sesame"], keywords: [
    "sesame", "tahini", "tahina", "benne", "gingelly"] },
  wheat: { label: "wheat", major: true, facets: [], keywords: [
    "wheat", "spelt", "semolina", "durum", "farina", "farro", "couscous", "seitan", "bulgur",
    "kamut", "einkorn", "emmer", "triticale", "wholewheat", "breadcrumb", "breadcrumbs"] },
  // 2026-10-02: "gluten-free" is a claim, not a listing — the same shape tree-nut's own
  // "nut-free" exclusion already handles below. Without it, a name or label that says "Oats,
  // gluten-free" matched the bare keyword "gluten" and escalated straight to `listed`.
  gluten: { label: "gluten", major: false, facets: ["contains_gluten"], keywords: [
    "gluten", "wheat", "barley", "rye", "spelt", "malt", "semolina", "durum", "farina", "farro",
    "couscous", "seitan", "bulgur", "kamut", "einkorn", "emmer", "triticale", "malted",
    "wholewheat", "breadcrumb", "breadcrumbs"], exclusions: ["gluten-free", "gluten free"] },
  // finding #9: `shellfish` stays the combined, account-facing class (the picker's one "Shellfish"
  // chip, lib/reference.ts) with `major: false` — R1's "not_listed allows for the nine" never
  // applies here on its own, more cautious than the letter of R1, never less. FALCPA's actual
  // ninth major allergen is CRUSTACEAN shellfish specifically (shrimp, crab, lobster, crayfish,
  // krill) — molluscs (clam, mussel, oyster, scallop, squid, octopus) are not one of the nine.
  // `crustacean` below adds that allowance as its OWN evidence key, computed for every revision
  // alongside `shellfish`; `constraints.ts` includes its finding whenever the account avoids
  // `shellfish`, so a complete label naming no crustacean clears the crustacean-specific concern
  // even while the combined `shellfish` finding (mustard-style, non-major) stays exactly as it was.
  // Deliberately NOT wired into the account picker or EVIDENCE_KEYS's legacy alias table beyond a
  // narrow, one-off legacy-tag recovery (20261118090000_allergen_evidence.sql, the same pattern the
  // wheat/gluten recovery already uses) — an account still avoids one "Shellfish" setting.
  shellfish: { label: "shellfish", major: false, facets: ["shellfish"], keywords: [
    "shellfish", "crustacean", "crustaceans", "shrimp", "shrimps", "prawn", "prawns", "crab",
    "crabs", "lobster", "lobsters", "crayfish", "crawfish", "langoustine", "mussel", "mussels",
    "clam", "clams", "oyster", "oysters", "scallop", "scallops", "squid", "calamari", "octopus",
    "krill", "crabmeat"] },
  // finding #9 (FIX): crustacean-only keywords, deliberately with NO facet escalation — Jev's
  // `shellfish` facet answers for the combined class (crustacean and mollusc alike), so applying it
  // here would over-flag a mollusc-only food as crustacean-listed. Text and legacy tags only.
  crustacean: { label: "crustacean shellfish", major: true, facets: [], keywords: [
    "crustacean", "crustaceans", "shrimp", "shrimps", "prawn", "prawns", "crab", "crabs", "lobster", "lobsters", "crayfish",
    "crawfish", "langoustine", "krill", "crabmeat"] },
};

/**
 * Aliases for the same rule, so "milk" and "dairy" are one allergen.
 *
 * sol FIX (review round 1, phase 13 slice 2): "crustacean shellfish" is FALCPA's own name for the
 * ninth major allergen — exactly the `crustacean` rule's own `label` above — but used to alias to
 * the broader, non-major combined `shellfish` key instead. An account naming that specific major
 * allergen was then judged against the wrong rule: `major: false`, so R1's not_listed clearance
 * for one of the nine never applied, and the broader rule also (correctly, for ITS OWN purpose)
 * flags molluscs the account never actually named as an allergen. `crustaceans`/`molluscs` stay
 * mapped to the combined key: those are genuinely the broader class, not the FALCPA-specific name.
 */
const ALIASES: Readonly<Record<string, string>> = {
  milk: "dairy", lactose: "dairy", casein: "dairy", whey: "dairy", eggs: "egg", soya: "soy", soybean: "soy", soybeans: "soy",
  peanuts: "peanut", "tree nuts": "tree-nut", "tree nut": "tree-nut", tree_nut: "tree-nut",
  nuts: "tree-nut", "sesame-seeds": "sesame", "crustacean shellfish": "crustacean",
  crustaceans: "shellfish", molluscs: "shellfish",
};

export function allergenKey(name: string): string {
  const key = name.toLowerCase().trim();
  return ALIASES[key] ?? key;
}

/**
 * The rule for an allergen key. A name outside the table (an account-defined allergen such as
 * "mustard") is matched deterministically against the ingredient text by its own name and its
 * singular/plural forms ("cherry" also names "Cherries"), is never sent to Jev (§9 R4), and is
 * never one of the nine.
 */
export function allergenRule(name: string): AllergenRule {
  const key = allergenKey(name);
  if (isBuiltInAllergen(key)) return ALLERGEN_RULES[key];
  return { label: key, major: false, keywords: nameForms(key), facets: [] };
}

/** Whether `key` (already normalized) is one of the built-in rules above. */
export function isBuiltInAllergen(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(ALLERGEN_RULES, key);
}

/** A custom allergen's own name with its regular English plural or singular forms. */
function nameForms(key: string): string[] {
  const forms = new Set([key]);
  if (/[^aeiou]y$/.test(key)) forms.add(`${key.slice(0, -1)}ies`);
  if (/(?:s|x|z|ch|sh|o)$/.test(key)) forms.add(`${key}es`);
  if (!key.endsWith("s")) forms.add(`${key}s`);
  if (key.endsWith("ies")) forms.add(`${key.slice(0, -3)}y`);
  if (/(?:ses|xes|zes|ches|shes|oes)$/.test(key)) forms.add(key.slice(0, -2));
  if (key.endsWith("s") && !key.endsWith("ss")) forms.add(key.slice(0, -1));
  return [...forms];
}

/** The allergen keys every revision's evidence is computed and stored for. */
export const EVIDENCE_KEYS = Object.keys(ALLERGEN_RULES);
