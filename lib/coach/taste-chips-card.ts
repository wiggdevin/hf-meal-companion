// Pure taste-chip proposal card schema, hydration, and confirm request builder.
import { z } from "zod";
import { CUISINES, CUISINES_MAX, type CuisineKey } from "@/lib/profile/cuisines";
import { tasteDislike, type TasteDislike } from "@/lib/profile/taste";
import { provenanceSchema } from "@/lib/provenance";
import type { TasteConfirmRequest } from "@/lib/profile/taste-confirm";

export const PROPOSAL_DISLIKES_MAX = 16;
const chip = <K extends z.ZodType<string>>(key: K) => z.object({ key, label: z.string().min(1).max(80), p: z.number().min(0.8).max(1) }).strict();
const dislikeKey = z.string().refine((v) => tasteDislike(v) === v, "not a taste dislike");

export const tasteChipsProposalSchema = z.object({
  kind: z.literal("taste_chips_proposal"), v: z.literal(1), id: z.string().min(1).max(64),
  dislikes: z.array(chip(dislikeKey)).max(PROPOSAL_DISLIKES_MAX),
  cuisines: z.array(chip(z.enum(CUISINES))).max(CUISINES_MAX),
  provenance: provenanceSchema.optional(),
}).strict().refine((card) => card.dislikes.length + card.cuisines.length > 0, "a proposal needs a chip");

export type TasteChipsProposal = z.infer<typeof tasteChipsProposalSchema>;
type ProposedChip = { key: string; label: string; p: number };

export function hydrateTasteChipsProposal(
  id: string, chips: { dislikes: readonly ProposedChip[]; cuisines: readonly ProposedChip[] },
): TasteChipsProposal | null {
  const parsed = tasteChipsProposalSchema.safeParse({
    kind: "taste_chips_proposal", v: 1, id,
    dislikes: chips.dislikes.slice(0, PROPOSAL_DISLIKES_MAX), cuisines: chips.cuisines.slice(0, CUISINES_MAX),
  });
  return parsed.success ? parsed.data : null;
}

export function coachConfirmRequest(
  card: TasteChipsProposal, messageId: string, picks: { dislikes: readonly string[]; cuisines: readonly string[] }, actionId: string,
): TasteConfirmRequest | null {
  const offeredDislikes = new Set(card.dislikes.map((c) => c.key));
  const offeredCuisines = new Set<string>(card.cuisines.map((c) => c.key));
  const dislikes = [...new Set(picks.dislikes)];
  const cuisines = [...new Set(picks.cuisines)];
  if (!(dislikes.length + cuisines.length) || !dislikes.every((k) => offeredDislikes.has(k)) || !cuisines.every((k) => offeredCuisines.has(k))) return null;
  return {
    actionId, source: "coach", dislikes: dislikes as TasteDislike[], cuisines: cuisines as CuisineKey[],
    coach: { messageId, proposalId: card.id },
  };
}
