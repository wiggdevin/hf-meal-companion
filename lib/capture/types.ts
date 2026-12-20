/** Shared capture wire contracts (contracts §5). Pure, no I/O or server imports. */
import { z } from "zod";
import type { PolicyVerdict } from "@/lib/policy/constraints";
import type { Provenance } from "@/lib/types";

const SLOT_IDS = [
  "coffee", "pouches-pre", "post-refuel", "meal-1", "meal-2", "meal-3",
  "meal-4", "meal-5", "meal-6", "hot-chocolate",
] as const;
export const SIGN_CONTENT_TYPES = ["image/jpeg", "image/png", "audio/mp4", "audio/aac", "audio/mpeg", "audio/wav"] as const;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MEDIA_PATH = /^media\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|m4a|aac|mp3|wav)$/;
const MAX_SIGN_BYTES = 8_388_608;

export type SignRequest = { kind: "image" | "audio"; contentType: string; bytes: number };
export type SignResponse = { path: string; uploadUrl: string; expiresInSeconds: number };
export const signRequestSchema: z.ZodType<SignRequest> = z.object({
  kind: z.enum(["image", "audio"]),
  contentType: z.enum(SIGN_CONTENT_TYPES),
  bytes: z.number().int().min(1).max(MAX_SIGN_BYTES),
});

export type ProposeRequest =
  | { method: "text"; localDate: string; tz: string; slot?: string; text: string }
  | { method: "voice" | "label" | "photo"; localDate: string; tz: string; slot?: string; mediaPath: string };

/** Mirrors `MealComponentRoleAdvice` without importing Jev code into client graphs. */
export type DraftRoleAdvice = {
  foodRefId: string;
  suggestedRole: "protein_anchor" | "carb_source" | "fat_source" | "produce_or_free" | "mixed_dish";
  proposedRole: "protein" | "carb" | "fat" | null;
  currentRole: "protein" | "carb" | "fat" | null;
  reason: string; confidence: number; requiresConfirmation: boolean;
};

export type DraftItem = {
  seq: number; label: string; foodRefId: string | null; catalogFoodRevisionId: number | null;
  grams: number; qty: number; unit: string; portionId: number | null; confidence: number;
  policy: PolicyVerdict;
  alternatives: {
    foodRefId: string; label: string; score: number;
    catalogFoodRevisionId?: number; grams?: number; policy?: PolicyVerdict;
  }[];
  autoResolved: boolean;
  roleAdvice?: DraftRoleAdvice;
};

export type ProposeResponse = {
  draftId: string; method: ProposeRequest["method"]; items: DraftItem[];
  labelFood?: {
    name: string; brand?: string; per100g: Record<string, number | null>;
    ingredientsText?: string; allergenTags: string[];
    allergenWarnings?: { allergen: string; outcome: "present" | "absent" | "unknown"; text: string }[];
  };
  notes: string[];
  spend: { usedToday: number; softCap: number };
  timings?: { model: number; ground: number };
  provenance?: Provenance;
};

const baseFields = { localDate: z.string().regex(LOCAL_DATE, "must be YYYY-MM-DD"), tz: z.string().min(1).max(64), slot: z.enum(SLOT_IDS).optional() };
export const proposeRequestSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("text"), ...baseFields, text: z.string().min(1).max(2000) }),
  z.object({ method: z.enum(["voice", "label", "photo"]), ...baseFields, mediaPath: z.string().regex(MEDIA_PATH, "must be media/<uid>/<uuid>.<ext>") }),
]);
