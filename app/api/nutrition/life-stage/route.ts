/** GET /api/nutrition/life-stage — the pregnancy and breastfeeding this account has recorded, for the reference values on Today. */
import type { LifeStage } from "@/lib/nutrients/dri";
import { HttpError, requireUser, enforceRateLimit, noStoreAll } from "@/app/api/shopping/_route";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Conditions are free text. The pace holds match the word anywhere, to be safe; here the whole answer must say it, so that
// "Pregnancy loss last year" or "Not pregnant" never puts pregnancy values on Today.
const NOW = String.raw`^(?:i'?m |i am |currently |\d{1,2} (?:weeks?|months?) )*`;
const STAGES: readonly { stage: LifeStage; profileId: string; says: RegExp }[] = [
  { stage: "pregnancy", profileId: "pregnancy", says: new RegExp(`${NOW}(?:pregnant|pregnancy|expecting)$`) },
  { stage: "breastfeeding", profileId: "lactation", says: new RegExp(`${NOW}(?:(?:breast|chest)[- ]?feeding|lactating|lactation)$`) },
];
const plain = (text: unknown) => typeof text === "string" ? text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").replace(/[.!]+$/, "").trim() : "";

export const GET = (req: Request) => noStoreAll(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`nutrition:life-stage:${userId}`, 60, 60);
  const [constraints, profiles] = await Promise.all([
    client.from("constraint_profiles").select("conditions").eq("user_id", userId).maybeSingle(),
    client.from("user_dietary_profiles").select("profile_id").eq("user_id", userId),
  ]);
  if (constraints.error || profiles.error) throw new HttpError(503, "life_stage_unavailable", "Could not read the account's health answers.");
  const stored = (constraints.data as { conditions: unknown } | null)?.conditions;
  const said = Array.isArray(stored) ? stored.map(plain) : [];
  const chosen = new Set((profiles.data as { profile_id: unknown }[] | null ?? []).map((r) => r.profile_id));
  return { stages: STAGES.filter((s) => chosen.has(s.profileId) || said.some((t) => s.says.test(t))).map((s) => s.stage) };
});
