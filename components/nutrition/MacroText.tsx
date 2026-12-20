import MacroIcon from "@/components/nutrition/MacroIcon";
import { MACRO_SPEC, MACROS, formatMacro, spokenMacro, type MacroKey, type MacroValues } from "@/components/nutrition/spec";
import { boundWords, proteinShortGrams, type Bound } from "@/lib/nutrition-display";

type MacroLabel = "abbr" | "word" | "letter" | "icon" | "none";

export function MacroFigure({ macro, value, label = "abbr", bound, className = "" }: {
  macro: MacroKey; value: number | null; label?: MacroLabel; bound?: Bound; className?: string;
}) {
  const spec = MACRO_SPEC[macro];
  const name = macro === "kcal" ? "kcal" : label === "abbr" ? spec.abbr : label === "word" ? spec.label.toLowerCase() : label === "letter" ? spec.letter : "";
  const words = value === null ? "" : boundWords(bound);
  return <span className={`inline-flex items-baseline gap-1 whitespace-nowrap tabular-nums ${className}`.trim()}>
    {words && <span className="text-muted" data-bound={bound}>{words}</span>}
    <span className="sr-only">{spokenMacro(macro, value)}</span>
    {label === "icon" && <span aria-hidden="true" className="self-center"><MacroIcon macro={macro} size={14} /></span>}
    <span aria-hidden="true" className={`font-semibold ${value === null ? "text-muted" : spec.ink}`}>
      {value === null ? "—" : `${formatMacro(value)}${macro === "kcal" ? "" : "g"}`}</span>
    {name && (label !== "icon" || macro === "kcal") && <span aria-hidden="true"
      className={label === "abbr" && macro !== "kcal" ? "text-overline tracking-[0.08em] text-muted" : "text-muted"}>{name}</span>}
  </span>;
}

export function MacroLine({ values, label = "abbr", only = MACROS, bound, className = "" }: {
  values: MacroValues; label?: MacroLabel; only?: readonly MacroKey[]; bound?: Bound; className?: string;
}) {
  return <span className={`inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-tiny ${className}`.trim()}>
    {only.map((key, i) => <span key={key} className="inline-flex items-baseline gap-2">
      {i > 0 && <span aria-hidden="true" className="text-text-faint">·</span>}
      <MacroFigure macro={key} value={values[key]} label={label} bound={i === 0 ? bound : undefined} />
    </span>)}
  </span>;
}

export function ProteinShort({ gap, className = "" }: { gap: number | null | undefined; className?: string }) {
  const grams = proteinShortGrams(gap);
  if (grams === null) return null;
  return <span className={`whitespace-nowrap tabular-nums ${className}`.trim()} data-protein-short="">
    <span className={`font-semibold ${MACRO_SPEC.protein.ink}`}>{formatMacro(grams)}g</span> short of protein
  </span>;
}
