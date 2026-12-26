// Derives strict, flat, provider, replay, and wire schemas from registered ActionSpecs.
import { z } from "zod";
import { NAMED_WIRE_FIELDS, type NamedWireKey } from "@/lib/coach/actions/wire-fields";
import type { ActionSpec, SpecTypes } from "@/lib/coach/actions/spec";

export type SchemaSpec = Pick<ActionSpec<SpecTypes>, "kind" | "input" | "normalizeInput" | "wire" | "replay" | "normalizeReplay">;
type Discriminable = Parameters<typeof z.discriminatedUnion>[1];

function positionalFields(specs: readonly SchemaSpec[]): Record<string, z.ZodType> {
  const fields: Record<string, z.ZodType> = {};
  for (const spec of specs) for (const [name, schema] of Object.entries(spec.wire.fields ?? {})) {
    if (fields[name] && JSON.stringify(z.toJSONSchema(fields[name])) !== JSON.stringify(z.toJSONSchema(schema))) {
      throw new Error(`coach action field "${name}" has two different wire forms`);
    }
    fields[name] ??= schema;
  }
  return fields;
}

const positionalLength = (spec: SchemaSpec, side: "numbers" | "strings") =>
  (spec.wire[side]?.length ?? 0) + ((side === "numbers" ? spec.wire.numbersRest?.max : spec.wire.stringsRest?.max) ?? 0);

function positionalDoc(specs: readonly SchemaSpec[], side: "numbers" | "strings"): string {
  const entries: string[] = [];
  for (const spec of specs) {
    const rest = side === "numbers" ? spec.wire.numbersRest : spec.wire.stringsRest;
    const fields = [...(spec.wire[side] ?? []), ...(rest ? [`...${rest.field}`] : [])];
    if (!fields.length) continue;
    const entry = `${spec.wire.docLabel ?? spec.kind} [${fields.join(", ")}]${(side === "numbers" ? spec.wire.numbersDoc : spec.wire.stringsDoc) ?? ""}`;
    if (!entries.includes(entry)) entries.push(entry);
  }
  return entries.join("; ");
}

// Two or more zeros in a numeric rest list indicate padding; a single 0 is Sunday.
const restValues = (values: number[]) => {
  const padding = values.filter((v) => v === 0).length > 1;
  return [...new Set(values.filter((v) => typeof v === "number" && !(padding && v === 0)))];
};

export function buildActionSchemas(specs: readonly SchemaSpec[]) {
  const kinds = specs.map((s) => s.kind) as [string, ...string[]];
  const byKind = new Map(specs.map((s) => [s.kind, s]));
  const used = new Set(specs.flatMap((s) => s.wire.named));
  const named = (Object.keys(NAMED_WIRE_FIELDS) as NamedWireKey[]).filter((k) => used.has(k));
  const positional = positionalFields(specs);
  const numericArgs = () => z.array(z.number()).max(Math.max(...specs.map((s) => positionalLength(s, "numbers"))));
  const longest = Math.max(...specs.map((s) => positionalLength(s, "strings"))), stringArgs = (max = longest) => z.array(z.string().max(2000)).max(max);
  const flat = z.object({
    kind: z.enum(kinds),
    ...Object.fromEntries(named.map((k) => { const f: { provider: z.ZodType; lenient?: z.ZodType } = NAMED_WIRE_FIELDS[k]; return [k, (f.lenient ?? f.provider).optional()]; })),
    ...Object.fromEntries(Object.entries(positional).map(([k, s]) => [k, s.optional()])),
    numericArgs: numericArgs().optional(),
    // Gemini reads the limit only as a hint. A list that is longer goes to its own action, so that it does not cost the whole answer.
    stringArgs: stringArgs(longest * 3).optional(),
  });
  const provider = z.object({
    kind: z.enum(kinds), ...Object.fromEntries(named.map((k) => [k, NAMED_WIRE_FIELDS[k].provider])),
    numericArgs: numericArgs().describe(`Positional numbers: ${positionalDoc(specs, "numbers")}. Use [] otherwise.`),
    stringArgs: stringArgs().describe(`Positional strings: ${positionalDoc(specs, "strings")}. Use [] otherwise.`),
  });
  const specOf = (v: unknown) => typeof v === "object" && v !== null ? byKind.get((v as { kind?: unknown }).kind as string) : undefined;
  const makeUnion = (key: "input" | "replay", norm: "normalizeInput" | "normalizeReplay") => z.preprocess(
    (v) => { const fn = specOf(v)?.[norm]; return fn ? fn(v as Record<string, unknown>) : v; },
    z.discriminatedUnion("kind", specs.map((s) => s[key]) as unknown as Discriminable),
  );
  const strict = makeUnion("input", "normalizeInput"), replay = makeUnion("replay", "normalizeReplay");

  function stripEmpty(wire: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {}, keepNull = specOf(wire)?.wire.keepNull ?? [];
    for (const [key, value] of Object.entries(wire)) {
      if (value === undefined) continue;
      if (value === null) { if (keepNull.includes(key)) out[key] = null; continue; }
      if ((typeof value === "string" && !value.trim()) || value === 0) continue;
      if (Array.isArray(value)) {
        if (!value.length) continue;
        if (value.every((i) => typeof i !== "object" || i === null)) { out[key] = [...value]; continue; }
        const items = value.filter((i) => typeof (i as { name?: unknown }).name === "string" && (i as { name: string }).name.trim());
        if (items.length) out[key] = items.map((i) => stripEmpty(i as Record<string, unknown>));
        continue;
      }
      if (typeof value === "object") { const inner = stripEmpty(value as Record<string, unknown>); if (Object.keys(inner).length) out[key] = inner; continue; }
      out[key] = value;
    }
    return out;
  }

  function expandCompactArgs(cleaned: Record<string, unknown>): Record<string, unknown> {
    const { numericArgs: nv, stringArgs: sv, ...expanded } = cleaned;
    const numbers = Array.isArray(nv) ? nv as number[] : [], strings = Array.isArray(sv) ? sv as string[] : [];
    const wire = specOf(expanded)?.wire;
    (wire?.numbers ?? []).forEach((n, i) => { if (expanded[n] === undefined && typeof numbers[i] === "number" && numbers[i] !== 0) expanded[n] = numbers[i]; });
    (wire?.strings ?? []).forEach((n, i) => { if (expanded[n] === undefined && typeof strings[i] === "string" && strings[i].trim()) expanded[n] = strings[i]; });
    const fixedNum = wire?.numbers?.length ?? 0, fixedStr = wire?.strings?.length ?? 0;
    if (wire?.numbersRest && expanded[wire.numbersRest.field] === undefined && numbers.length > fixedNum) {
      const vals = restValues(numbers.slice(fixedNum)); if (vals.length) expanded[wire.numbersRest.field] = vals;
    }
    if (wire?.stringsRest && expanded[wire.stringsRest.field] === undefined && strings.length > fixedStr) expanded[wire.stringsRest.field] = strings.slice(fixedStr);
    return expanded;
  }

  const actionCandidate = (wire: z.infer<typeof flat>, today?: string): unknown => {
    const cleaned = expandCompactArgs(stripEmpty(wire));
    const candidate = cleaned.date === undefined && cleaned.from === undefined && today !== undefined ? { ...cleaned, date: today } : cleaned;
    const rule = specOf(cleaned)?.wire.candidate, accepted = rule ? rule(candidate, cleaned) : candidate;
    if (accepted === null) return null;
    const parsed = strict.safeParse(accepted);
    return parsed.success ? parsed.data : null;
  };
  const wireFor = (today?: string) => {
    const msg = "the action is not a supported action shape";
    return flat.superRefine((w, ctx) => { if (actionCandidate(w, today) === null) ctx.addIssue({ code: "custom", message: msg }); })
      .transform((w, ctx) => { const c = actionCandidate(w, today); if (c === null) { ctx.addIssue({ code: "custom", message: msg }); return z.NEVER; } return c; });
  };
  return { kinds, flat, provider, strict, replay, wireFor };
}
