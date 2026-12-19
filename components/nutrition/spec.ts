export const MACROS = ["kcal", "protein", "carbs", "fat"] as const;
export type MacroKey = (typeof MACROS)[number];
type GramMacro = Exclude<MacroKey, "kcal">;
export const GRAM_MACROS: readonly GramMacro[] = ["protein", "carbs", "fat"];
export type MacroValues = Record<MacroKey, number | null>;

type MacroSpec = { label: string; abbr: string; letter: string; unit: "kcal" | "g"; ink: string; fill: string; kcalPerGram: number | null };

export const MACRO_SPEC: Record<MacroKey, MacroSpec> = {
  kcal: { label: "Calories", abbr: "kcal", letter: "K", unit: "kcal", ink: "kcal", fill: "macro-kcal", kcalPerGram: null },
  protein: { label: "Protein", abbr: "PRO", letter: "P", unit: "g", ink: "macro-ink-protein", fill: "macro-protein", kcalPerGram: 4 },
  carbs: { label: "Carbs", abbr: "CAR", letter: "C", unit: "g", ink: "macro-ink-carbs", fill: "macro-carbs", kcalPerGram: 4 },
  fat: { label: "Fat", abbr: "FAT", letter: "F", unit: "g", ink: "macro-ink-fat", fill: "macro-fat", kcalPerGram: 9 },
};

const whole = (n: number) => Math.round(n).toLocaleString("en-US");
export const formatMacro = (value: number): string => whole(value);

export function energySplit(values: MacroValues): Record<GramMacro, number> | null {
  if (GRAM_MACROS.some((k) => values[k] === null)) return null;
  const energy = GRAM_MACROS.map((k) => values[k]! * MACRO_SPEC[k].kcalPerGram!);
  const total = energy[0] + energy[1] + energy[2];
  return total > 0 ? { protein: energy[0] / total, carbs: energy[1] / total, fat: energy[2] / total } : null;
}

export function spokenMacro(key: MacroKey, value: number | null): string {
  if (value === null) return `${MACRO_SPEC[key].label} unknown`;
  return key === "kcal" ? `${whole(value)} calories` : `${whole(value)} grams ${MACRO_SPEC[key].label.toLowerCase()}`;
}
