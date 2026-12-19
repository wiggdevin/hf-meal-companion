import "server-only";
import { hydrateTasteChipsProposal, type TasteChipsProposal } from "@/lib/coach/taste-chips-card";
import { TASTE_WORD, tasteTextRoute } from "@/lib/profile/taste-safety";
import { suggestTasteChips, tasteChipsEnabled } from "@/lib/server/taste-chips";
import { byJev } from "@/lib/provenance";

export const TASTE_CARD_DEADLINE_MS = 2_000;
export const mayProposeTaste = (text: string): boolean =>
  tasteChipsEnabled() && TASTE_WORD.test(text) && tasteTextRoute(text).route === "send";

export async function tasteChipsCard(text: string, userId: string, newId: () => string, signal?: AbortSignal): Promise<TasteChipsProposal | null> {
  if (!mayProposeTaste(text)) return null;
  const suggestion = await suggestTasteChips(text, { userId, deadlineMs: TASTE_CARD_DEADLINE_MS, signal });
  if (suggestion.route !== "send" || !suggestion.jev) return null;
  const card = hydrateTasteChipsProposal(newId(), suggestion);
  return card ? { ...card, provenance: byJev("profile-taste") } : null;
}
