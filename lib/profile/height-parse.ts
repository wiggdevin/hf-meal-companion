import { CM_MAX, CM_MIN, FEET_MAX, FEET_MIN, ftInToCm } from "@/lib/units/height";
import { lbToKg } from "@/lib/health/units";

export type ParsedHeight = { cm: number; ft: number; inches: number };
export type HeightParseOptions = { allowBare?: boolean };
export type ParsedWeight = { lb: number; kg: number };
export type WeightParseOptions = { allowBare?: boolean };
const INCHES_PER_FOOT = 12;
const INCHES_ONLY = { min: FEET_MIN * INCHES_PER_FOOT, max: FEET_MAX * INCHES_PER_FOOT + 11 };
const VULGAR: Readonly<Record<string, string>> = { "½": ".5", "¼": ".25", "¾": ".75" };
const FEET_WORD = "(?:'|ft|feet|foot)";
const INCH_WORD = "(?:\"|in|inch|inches)";
const NUM = "(\\d{1,2}(?:\\.\\d+)?)";
const FEET_MARKED = new RegExp(`^(\\d)\\s*${FEET_WORD}(?:\\s*(?:and\\s+|,\\s*|-\\s*)?${NUM}\\s*${INCH_WORD}?)?$`);
const FEET_SPACED = new RegExp(`^(\\d)\\s*(?:-|\\s)\\s*${NUM}\\s*${INCH_WORD}?$`);
const INCHES_MARKED = new RegExp(`^(\\d{2,3}(?:\\.\\d+)?)\\s*${INCH_WORD}$`);
const WEIGHT = /^(\d{2,3}(?:\.\d+)?)\s*(lbs?|pounds?|#)?$/;
const AGE = /^(?:i'?m\s+|i am\s+)?(\d{1,3})[\s-]*(?:years?(?:[\s-]*old)?|yrs?(?:\s*old)?|yo|y\/o)?$/;
export const WEIGHT_LB_RANGE = { min: 45, max: 880 } as const;
// Under-18 is accepted here so `isMinorOn` shows the friendly stop instead of a format error.
export const AGE_RANGE = { min: 13, max: 110 } as const;
function normalize(text: string): string {
  return text.trim().toLowerCase()
    .replace(/(\d+)\s*([½¼¾])/g, (_, w: string, p: string) => `${w}${VULGAR[p]}`)
    .replace(/(\d+)[\s-]+(1|3)\/(2|4)(?!\d)/g, (_, w: string, t: string, b: string) => String(Number(w) + Number(t) / Number(b)))
    .replace(/[’‘′`´]/g, "'").replace(/[″“”]/g, "\"").replace(/''/g, "\"")
    .replace(/\.(?!\d)/g, "").replace(/\s+/g, " ").trim();
}

function result(ft: number, inches: number): ParsedHeight | null {
  if (!Number.isInteger(ft) || ft < FEET_MIN || ft > FEET_MAX || !Number.isFinite(inches) || inches < 0 || inches >= INCHES_PER_FOOT) return null;
  const cm = ftInToCm(ft, inches);
  return cm >= CM_MIN && cm <= CM_MAX ? { cm, ft, inches } : null;
}

function fromTotalInches(total: number): ParsedHeight | null {
  if (!Number.isFinite(total) || total < INCHES_ONLY.min || total > INCHES_ONLY.max) return null;
  const ft = Math.floor(total / INCHES_PER_FOOT);
  return result(ft, Math.round((total - ft * INCHES_PER_FOOT) * 10) / 10);
}

export function parseHeight(text: string, options: HeightParseOptions = {}): ParsedHeight | null {
  const s = normalize(text);
  if (!s) return null;
  const marked = FEET_MARKED.exec(s) ?? FEET_SPACED.exec(s);
  if (marked) return result(Number(marked[1]), marked[2] === undefined ? 0 : Number(marked[2]));
  const inchesOnly = INCHES_MARKED.exec(s);
  if (inchesOnly) return fromTotalInches(Number(inchesOnly[1]));
  if ((options.allowBare ?? true) && /^\d{1,3}(?:\.\d+)?$/.test(s)) {
    const v = Number(s);
    return Number.isInteger(v) && v >= FEET_MIN && v <= FEET_MAX ? result(v, 0) : fromTotalInches(v);
  }
  return null;
}

export function heightFromParts(feet: string, inches: string): ParsedHeight | null {
  const ft = feet.trim();
  const inch = inches.trim();
  if (!/^\d$/.test(ft) || (inch !== "" && !/^\d{1,2}(?:\.\d+)?$/.test(inch))) return null;
  return result(Number(ft), inch === "" ? 0 : Number(inch));
}

export function parseWeight(text: string, options: WeightParseOptions = {}): ParsedWeight | null {
  const match = WEIGHT.exec(normalize(text));
  if (!match || (!match[2] && !(options.allowBare ?? true))) return null;
  const lb = Number(match[1]);
  return Number.isFinite(lb) && lb >= WEIGHT_LB_RANGE.min && lb <= WEIGHT_LB_RANGE.max
    ? { lb, kg: Math.round(lbToKg(lb) * 10) / 10 } : null;
}

export function parseAge(text: string): number | null {
  const match = AGE.exec(normalize(text));
  const age = match ? Number(match[1]) : NaN;
  return Number.isInteger(age) && age >= AGE_RANGE.min && age <= AGE_RANGE.max ? age : null;
}
