// The meal photos of some days. The block names the entries only: the phone asks for each picture itself, with a link that lasts an hour.
import { z } from "zod";

export const MAX_PHOTOS = 24;
export const mealPhotoSchema = z.object({
  entryId: z.uuid(), date: z.iso.date(), at: z.string().regex(/^\d{2}:\d{2}$/), title: z.string().min(1).max(160),
}).strict();
export const photosBlockV1Schema = z.object({
  kind: z.literal("photos"), v: z.literal(1), id: z.string().min(1),
  photos: z.array(mealPhotoSchema).min(1).max(MAX_PHOTOS),
}).strict();
export type PhotosBlockV1 = z.infer<typeof photosBlockV1Schema>;
export type MealPhoto = PhotosBlockV1["photos"][number];
