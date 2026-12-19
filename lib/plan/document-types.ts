/** Shared request/response schemas for POST /api/plan/document. Pure. */
import { z } from "zod";
import { groundedActionItemSchema, type GroundedActionItem } from "@/lib/coach/actions/fields";
import { SLOT_IDS } from "@/lib/coach/types";
import { parseRulesStamp, type RulesStamp } from "@/lib/foods/world/rules-stamp";
import { MAX_DOCUMENT_TEXT, MAX_PDF_BYTES } from "@/lib/plan/document-files";
import { INSPIRE_KINDS, type InspireResult } from "@/lib/plan/inspire-types";
import { provenanceSchema } from "@/lib/provenance";
import type { Macros, Provenance } from "@/lib/types";

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MEDIA_PATH = /^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png)$/i;
export const MAX_PDF_BASE64 = Math.ceil(MAX_PDF_BYTES / 3) * 4;
export const MAX_DOCUMENT_BODY = MAX_PDF_BASE64 + 4 * 1024;
export const MAX_MENU_CHECK = 160;

const slotFields = {
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  slot: z.enum(SLOT_IDS),
  slotTime: z.string().regex(CLOCK),
  targetKcal: z.number().int().min(100).max(3000).optional(),
};

export const documentRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("image"), mediaPath: z.string().regex(MEDIA_PATH), ...slotFields }),
  z.object({ kind: z.literal("pdf"), data: z.string().min(8).max(MAX_PDF_BASE64).regex(/^[A-Za-z0-9+/]+={0,2}$/), ...slotFields }),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(MAX_DOCUMENT_TEXT), ...slotFields }),
]);
export type DocumentRequest = z.infer<typeof documentRequestSchema>;

export type DocumentFood = { name: string; amount: string | null; amountUnreadable?: true };
export type DocumentMeal = { name: string; time: string | null; foods: DocumentFood[] };
export type DocumentDay = { label: string; meals: DocumentMeal[] };
export type LeftOutFood = { name: string; amount: string | null; reason: string };
export type DocumentMatch = {
  day: number; meal: number; title: string; items: GroundedActionItem[];
  left: LeftOutFood[]; totals: Macros; rules?: RulesStamp | null;
};
export type DocumentPlanResult = { kind: "meal_plan"; title: string | null; days: DocumentDay[]; match: DocumentMatch | null };
export type DocumentResult = (DocumentPlanResult | { kind: "other" } | InspireResult) & { provenance?: Provenance };

const text = (max: number) => z.string().min(1).max(max);
const food = z.object({ name: text(40), amount: z.string().max(40).nullable() });
const macros = { kcal: z.number(), protein: z.number(), carbs: z.number(), fat: z.number() };

export const documentResultSchema = z.union([
  z.object({
    kind: z.literal("meal_plan"), title: z.string().max(60).nullable(),
    days: z.array(z.object({
      label: text(60), meals: z.array(z.object({ name: text(60), time: z.string().regex(CLOCK).nullable(), foods: z.array(food).max(15) })).max(10),
    })).max(8),
    match: z.object({
      day: z.number().int().min(0), meal: z.number().int().min(0), title: text(60),
      items: z.array(groundedActionItemSchema).max(8),
      left: z.array(food.extend({ reason: text(120) })).max(15),
      totals: z.object(macros),
      rules: z.unknown().transform(parseRulesStamp).optional(),
    }).nullable(),
    provenance: provenanceSchema.optional(),
  }),
  z.object({ kind: z.literal("other"), provenance: provenanceSchema.optional() }),
  z.object({
    kind: z.enum(INSPIRE_KINDS), title: z.string().max(60).nullable(),
    ingredients: z.array(z.string().max(40)).max(15),
    menu: z.array(z.object({ name: text(60), ...macros, tip: z.string().max(80).nullable(), check: z.string().max(MAX_MENU_CHECK).nullable() })).max(3).optional(),
    provenance: provenanceSchema.optional(),
  }),
]);
