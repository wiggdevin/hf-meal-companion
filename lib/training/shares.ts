import { z } from "zod";

const handle = z.string().regex(/^[a-z0-9_]{3,24}$/);
const source = { kind: z.enum(["lift", "track"]), id: z.uuid() };
const draft = z.strictObject({ ...source, viewer: handle });
const choice = z.strictObject({ ...source, label: z.string().min(1).max(150) });
const revision = z.string().regex(/^[a-f0-9]{64}$/);
// The trace contains relative geometry only. No source timestamps, GPS points or notes.
export const sharePreviewSchema = z.strictObject({
  kind: z.enum(["lift", "run", "ride"]),
  owner: handle,
  viewer: handle,
  segments: z.array(z.array(z.strictObject({ lat: z.number(), lon: z.number() })).min(2).max(10000)),
  exercises: z.array(z.string().min(1).max(120)).max(12),
  distanceM: z.number().nonnegative().nullable(),
});
const card = sharePreviewSchema.extend({
  id: z.uuid(), mine: z.boolean(), kudos: z.boolean(), copied: z.boolean(),
});
export const shareFeedSchema = z.strictObject({
  choices: z.array(choice), cards: z.array(card), handle,
});
export const shareCardResponseSchema = z.strictObject({ card });
export const shareManagementSchema = z.strictObject({ owned: z.array(z.uuid()) });
export const sharePreviewResponseSchema = z.strictObject({ preview: sharePreviewSchema, revision });
export const shareActionSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("preview"), draft }),
  z.strictObject({ action: z.literal("share"), draft, revision, requestId: z.uuid() }),
  z.strictObject({ action: z.enum(["revoke", "copy", "kudos"]), id: z.uuid() }),
]);

export type ShareChoice = z.infer<typeof choice>;
export type ShareDraft = z.infer<typeof draft>;
export type SharePreview = z.infer<typeof sharePreviewSchema>;
export type ActivityCard = z.infer<typeof card>;
export type ShareAction = z.infer<typeof shareActionSchema>;
