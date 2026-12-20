export type CustomRule = { id: string; kind: "ingredient" | "cuisine" | "guidance"; text: string };

export function isCustomRule(value: unknown): value is CustomRule {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.id)
    && (item.kind === "ingredient" || item.kind === "cuisine" || item.kind === "guidance")
    && typeof item.text === "string" && item.text === item.text.trim()
    && [...item.text].length >= 2 && item.text.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(item.text)
    && Object.keys(item).every((k) => k === "id" || k === "kind" || k === "text");
}
// Fail closed on corrupt persisted rules so they never become an empty allowed profile.
export function parseCustomRules(value: unknown): CustomRule[] {
  if (!Array.isArray(value) || value.length > 30 || !value.every(isCustomRule)
    || new Set(value.map((r) => r.id)).size !== value.length) {
    throw new Error("Invalid stored custom food rules");
  }
  return value;
}

export function normalizeRuleText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("en").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .split(" ").map((w) => {
      if (w.length < 4 || w.endsWith("ss")) return w;
      if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
      if (w.endsWith("oes") || /(ches|shes|xes|zes)$/.test(w)) return w.slice(0, -2);
      return w.endsWith("s") ? w.slice(0, -1) : w;
    }).join(" ");
}

export function matchesRule(value: string, rule: CustomRule): boolean {
  const wanted = normalizeRuleText(rule.text);
  return Boolean(wanted) && ` ${normalizeRuleText(value)} `.includes(` ${wanted} `);
}

export function ingredientRuleMatches(rule: CustomRule, names: readonly string[]): boolean {
  return isCustomRule(rule) && rule.kind === "ingredient" && names.some((n) => matchesRule(n, rule));
}

export function mayHaveSubingredients(name: string): boolean {
  return /\b(?:crushed|canned|sauce|dressing|bread|paste|soup|spread|seasoned|mix|blend|prepared|marinated|stock|broth|sausage|yogurt|cheese|cereal|cracker|pasta|tofu|milk|butter|bar|powder)\b/i.test(name);
}
