import { z } from "zod";
import type { Provenance } from "@/lib/types";
export type { Provenance };
export const provenanceSchema: z.ZodType<Provenance> = z.discriminatedUnion("ai", [
  z.object({
    ai: z.literal(true), source: z.enum(["model", "jev"]),
    purpose: z.string().min(1).max(64).optional(),
  }).strict(),
  z.object({ ai: z.literal(false), source: z.literal("app") }).strict(),
]);
export function byModel(purpose?: string): Provenance {
  return purpose ? { ai: true, source: "model", purpose } : { ai: true, source: "model" };
}
export function byJev(purpose?: string): Provenance {
  return purpose ? { ai: true, source: "jev", purpose } : { ai: true, source: "jev" };
}
export const BY_APP: Provenance = Object.freeze({ ai: false, source: "app" }) as Provenance;
export function parseProvenance(value: unknown): Provenance | null {
  const parsed = provenanceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}
