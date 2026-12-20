import "server-only";
// Runs local safety check before Jev and writes nothing; user confirmation persists chips.
import { tastePayload } from "@/lib/ai/payloads";
import { systemOne } from "@/lib/ai/typesafe";
import { localOffer, matchFamilies, tasteChipsFromAnswers, type TasteSuggestion } from "@/lib/profile/taste-chips";
import { tasteFamilies } from "@/lib/profile/taste-families";
import { tasteTextRoute } from "@/lib/profile/taste-safety";

export type { TasteSuggestion };
export { tasteChipsEnabled } from "@/lib/server/taste-flag";

export async function suggestTasteChips(
  text: string, options: { userId: string; deadlineMs?: number; signal?: AbortSignal },
): Promise<TasteSuggestion> {
  const route = tasteTextRoute(text);
  if (route.route === "local") return { route: "local", reason: route.reason, offer: localOffer(route.reason) };
  const families = matchFamilies(text, tasteFamilies());
  const answers = await systemOne(tastePayload({ text, families }), {
    userId: options.userId,
    ...(options.deadlineMs !== undefined ? { deadlineMs: options.deadlineMs } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  return answers === null
    ? { route: "send", jev: false, likes: [], dislikes: [], cuisines: [] }
    : { route: "send", jev: true, ...tasteChipsFromAnswers(families, answers) };
}
