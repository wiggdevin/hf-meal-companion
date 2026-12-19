/** Zod schemas for capture structured outputs (re-validated post-parse). */
import { z } from "zod";
import { NUTRIENT_CODES, type NutrientCode } from "@/lib/nutrients/codes";
import { massGramsPerUnit, MAX_CAPTURE_GRAMS } from "@/lib/capture/quantity";

export type CapturePurpose = "textToItems" | "voiceToItems" | "labelToNutrients" | "photoToItems";
export type CaptureItem = { label: string; grams: number; qty: number; unit: string; confidence: number; brand?: string };
export type CaptureItems = { items: CaptureItem[]; notes: string[] };
export type LabelNutrients = {
  labelReadable?: boolean; name: string; brand?: string; servingGrams: number;
  per100g: Record<NutrientCode, number | null>; ingredientsText?: string;
};
const QTY_CAP_DEFAULT = 100;
export const captureItemSchema: z.ZodType<CaptureItem> = z.object({
  label: z.string().min(1).max(120),
  grams: z.number().min(0).max(MAX_CAPTURE_GRAMS),
  qty: z.number().min(0).max(MAX_CAPTURE_GRAMS * 1000),
  unit: z.string().min(1).max(24),
  confidence: z.number().min(0).max(1),
  brand: z.string().max(120).optional(),
}).superRefine((item, ctx) => {
  const massPerUnit = massGramsPerUnit(item.unit);
  const cap = massPerUnit === null ? QTY_CAP_DEFAULT : MAX_CAPTURE_GRAMS / massPerUnit;
  if (item.qty > cap) {
    ctx.addIssue({
      code: "too_big", maximum: cap, origin: "number", inclusive: true,
      path: ["qty"], message: `qty above ${Math.round(cap)} for unit ${item.unit}`,
    });
  }
}) as z.ZodType<CaptureItem>;
const itemsEnvelope = (): z.ZodType<CaptureItems> => z.object({
  items: z.array(captureItemSchema).max(20),
  notes: z.array(z.string().max(200)).max(5),
}) as z.ZodType<CaptureItems>;
export const textItemsSchema = itemsEnvelope();
export const voiceItemsSchema = itemsEnvelope();
export const photoItemsSchema = itemsEnvelope();
// Explicit keys avoid `additionalProperties`, which Gemini rejects.
export const per100gSchema = z.object(Object.fromEntries(
  NUTRIENT_CODES.map((code) => [code, z.number().min(0).max(100000).nullable()]),
) as unknown as Record<NutrientCode, z.ZodType<number | null>>);
export const labelNutrientsSchema: z.ZodType<LabelNutrients> = z.object({
  labelReadable: z.boolean(),
  name: z.string().min(1).max(160),
  brand: z.string().max(120).optional(),
  servingGrams: z.number().min(0).max(5000),
  per100g: per100gSchema,
  ingredientsText: z.string().max(4000).optional(),
}) as z.ZodType<LabelNutrients>;
export const CAPTURE_SCHEMAS: Record<CapturePurpose, z.ZodType> = {
  textToItems: textItemsSchema,
  voiceToItems: voiceItemsSchema,
  labelToNutrients: labelNutrientsSchema,
  photoToItems: photoItemsSchema,
};
