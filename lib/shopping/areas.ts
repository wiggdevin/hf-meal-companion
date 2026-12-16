/**
 * Saved home areas and temporary travel areas (JADOS 04a / A4).
 * Pure types, validation, and coordinate coarsening (~1 km privacy).
 */
import { z } from "zod";

export const AREA_KINDS = ["home", "travel"] as const;
export type ShoppingAreaKind = (typeof AREA_KINDS)[number];

export type ShoppingSavedArea = {
  id: string;
  userId: string;
  kind: ShoppingAreaKind;
  label: string;
  query: string;
  lat: number | null;
  lng: number | null;
  createdAt: string;
  updatedAt: string;
};

export const MAX_SAVED_AREAS_PER_USER = 12;

export const roundCoarseCoord = (value: number): number => Math.round(value * 100) / 100;

export const savedAreaCreateSchema = z
  .object({
    id: z.uuid().optional(),
    kind: z.enum(AREA_KINDS),
    label: z.string().trim().min(1, "Enter an area label.").max(120),
    query: z.string().trim().min(1, "Enter a ZIP code, neighborhood, or city.").max(160),
    lat: z.number().finite().min(-90).max(90).nullable().optional(),
    lng: z.number().finite().min(-180).max(180).nullable().optional(),
  })
  .strict()
  .refine(
    (row) => (row.lat == null) === (row.lng == null),
    "Latitude and longitude must both be provided or both omitted.",
  );

export const savedAreaDeleteSchema = z
  .object({
    id: z.uuid().optional(),
    kind: z.enum(AREA_KINDS).optional(),
  })
  .strict()
  .refine((row) => Boolean(row.id) !== Boolean(row.kind), "Specify either an area id or an area kind to erase.");

export type SavedAreaDraft = z.infer<typeof savedAreaCreateSchema>;
export type SavedAreaDelete = z.infer<typeof savedAreaDeleteSchema>;
