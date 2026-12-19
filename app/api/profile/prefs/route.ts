import { z } from "zod";
import { prefsPayload } from "@/lib/ai/payloads";
import { withJevBudget } from "@/lib/ai/request-budget";
import { systemOne } from "@/lib/ai/typesafe";
import { PREFERENCE_FLAGS } from "@/lib/profile/onboarding-state";
import { suggestTasteChips, tasteChipsEnabled } from "@/lib/server/taste-chips";
import { localOffer } from "@/lib/profile/taste-chips";
import { tasteTextRoute } from "@/lib/profile/taste-safety";
import { enforceRateLimit, HttpError, jsonRoute, readJson, requestIp, requireUser } from "../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const COOKING_EFFORT_SUGGESTION_THRESHOLD = 0.8;
export { COOKING_EFFORT_CHOICES, PREF_QUESTIONS } from "@/lib/profile/pref-questions";

const bodySchema = z.union([z.object({ text: z.string().max(2_000) }).strict(), z.object({ taste: z.string().max(2_000) }).strict()]);
const EMPTY = { flags: {}, cookingEffortSuggestion: null, mentionsFoods: 0, jev: false } as const;

export function POST(req: Request): Promise<Response> {
  return withJevBudget(() => handle(req));
}

function handle(req: Request): Promise<Response> {
  return jsonRoute(async () => {
    await enforceRateLimit(`profile-prefs:pre:ip:${requestIp(req)}`, 120, 60);
    const { userId } = await requireUser(req);
    await enforceRateLimit(`profile-prefs:${userId}`, 30, 60);
    const body = await readJson(req, bodySchema, 2048);
    if ("taste" in body) {
      if (!tasteChipsEnabled()) throw new HttpError(404, "not_enabled", "Taste chips are not available yet.");
      return suggestTasteChips(body.taste, { userId });
    }
    const route = tasteTextRoute(body.text);
    if (route.route === "local") return { ...EMPTY, route: "local", reason: route.reason, offer: localOffer(route.reason) };
    const answers = await systemOne(prefsPayload({ text: body.text }), { userId });
    if (answers === null) return { ...EMPTY, route: "send" };
    const effort = answers.cooking_effort;
    const cookingEffortSuggestion = effort.choice !== "unstated" && effort.confidence >= COOKING_EFFORT_SUGGESTION_THRESHOLD
      ? effort.choice : null;
    return {
      flags: Object.fromEntries(PREFERENCE_FLAGS.map((flag) => [flag, answers[flag].noul])),
      cookingEffortSuggestion, mentionsFoods: answers.mentions_specific_foods.noul, jev: true, route: "send",
    };
  });
}
