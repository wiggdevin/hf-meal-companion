/** Only write path for `user_dietary_profiles` (RLS-scoped; explicit named-facet confirmations only). */
import { z } from "zod";
import { profileDefinition } from "@/lib/policy/profiles/catalog";
import { buildFoodPreferenceRule, FOOD_PREFERENCE_PROFILE_ID } from "@/lib/policy/profiles/food-preference-rule";
import { isOfferedProfile, offeredCatalogSummaries, profileSummary } from "@/lib/policy/profiles/catalog-summary";
import { buildProfileInstance, type RuleItemConfirmation } from "@/lib/policy/profiles/loader";
import type { ProfileInstance, RuleItem } from "@/lib/policy/profiles/types";
import { deleteAccountProfileInstance, legacyBackedProfileIds, mergeAccountProfileInstance,
  readAccountProfileInstances } from "@/lib/server/dietary-profiles";
import { profileAffectsPace } from "@/lib/profile/rate-eligibility";
import { recomputeAfterHoldChange } from "@/lib/server/target-recompute";
import { enforceRateLimit, HttpError, jsonRoute, readJson, requireUser } from "../_route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const putBodySchema = z.union([
  z.object({
    profileId: z.string().min(1).max(160),
    confirmations: z.array(z.object({ facet: z.string().min(1).max(160), confirmed: z.boolean(), expiresAt: z.string().datetime().optional() })).max(60),
    options: z.record(z.string().min(1).max(80), z.boolean()).optional(),
  }).strict(),
  z.object({
    foodPreference: z.object({ foodName: z.string().min(1).max(40), strength: z.enum(["prefer", "avoid"]), confirmed: z.boolean() }),
  }).strict(),
]);

function mergedConfirmations(stored: ProfileInstance | null, incoming: readonly RuleItemConfirmation[]): RuleItemConfirmation[] {
  const byFacet = new Map<string, RuleItemConfirmation>();
  for (const r of stored?.rules ?? []) {
    if (r.confirmation === "unconfirmed") continue;
    const confirmed = r.confirmation === "confirmed";
    byFacet.set(r.facet, { facet: r.facet, confirmed, ...(confirmed && r.expiresAt !== undefined ? { expiresAt: r.expiresAt } : {}) });
  }
  for (const c of incoming) {
    const held = byFacet.get(c.facet), end = held?.expiresAt;
    // A rule that is on never ends sooner than it did: `null` is no end.
    const keep = held?.confirmed && c.confirmed && end !== undefined
      && (end === null || !c.expiresAt || Date.parse(c.expiresAt) < Date.parse(end));
    byFacet.set(c.facet, keep ? { ...c, expiresAt: end } : c);
  }
  return [...byFacet.values()];
}

export const GET = (req: Request): Promise<Response> => jsonRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`profile-instances:get:${userId}`, 60, 60);
  const [instances, legacy] = await Promise.all([readAccountProfileInstances(client, userId), legacyBackedProfileIds(client, userId)]);
  return { instances, catalog: offeredCatalogSummaries(), legacyProfileIds: [...legacy] };
});

export const PUT = (req: Request): Promise<Response> => jsonRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`profile-instances:put:${userId}`, 20, 60);
  const body = await readJson(req, putBodySchema, 4096);
  const confirmedAt = new Date().toISOString();
  if ("foodPreference" in body) {
    const { foodName, strength, confirmed } = body.foodPreference;
    const rule: RuleItem = {
      ...buildFoodPreferenceRule({ foodName, strength, confirmedAt, source: "user_stated" }),
      confirmation: confirmed ? "confirmed" : "declined",
    };
    const instance = await mergeAccountProfileInstance(client, userId, FOOD_PREFERENCE_PROFILE_ID, (stored) => ({
      profileId: FOOD_PREFERENCE_PROFILE_ID, source: "user_stated", confirmedAt,
      rules: [...(stored?.rules ?? []).filter((r) => r.facet !== rule.facet), rule],
    }));
    return { instance };
  }
  const { profileId, confirmations, options = {} } = body;
  const def = profileDefinition(profileId);
  const summary = profileSummary(profileId);
  if (!def || !summary || !isOfferedProfile(summary)) throw new HttpError(404, "not_found", "That profile is not in the catalog.");
  const knownFacets = new Set(def.templates.map((t) => t.facet));
  for (const c of confirmations) {
    if (!knownFacets.has(c.facet)) throw new HttpError(400, "unknown_facet", `"${c.facet}" is not one of ${profileId}'s rule items.`);
  }
  // Only a dated rule takes an end date: one on a permanent rule, such as an allergy, would switch it off later.
  const dated = new Set(def.templates.filter((t) => t.window === "expiry").map((t) => t.facet));
  const incoming = confirmations.map(({ expiresAt, ...c }) => (dated.has(c.facet) && expiresAt ? { ...c, expiresAt } : c));
  if (incoming.some((c) => "expiresAt" in c && Date.parse(c.expiresAt!) <= Date.parse(confirmedAt))) {
    throw new HttpError(400, "past_end_date", "Choose an end date that has not passed.");
  }
  const offered = new Map(summary.options.map((o) => [o.id, o.default]));
  for (const id of Object.keys(options)) {
    if (!offered.has(id)) throw new HttpError(400, "unknown_option", `"${id}" is not one of ${profileId}'s options.`);
  }
  const instance = await mergeAccountProfileInstance(client, userId, profileId, (stored) => {
    const built = buildProfileInstance(def, {
      source: "user_stated", confirmedAt, confirmations: mergedConfirmations(stored, incoming),
      options: { ...Object.fromEntries(offered), ...stored?.options, ...options },
    });
    return { profileId: built.profileId, source: built.source, confirmedAt: built.confirmedAt, rules: built.rules, options: built.options };
  });
  if (profileAffectsPace(profileId)) await recomputeAfterHoldChange(client, userId, "instances");
  return { instance };
});

export const DELETE = (req: Request): Promise<Response> => jsonRoute(async () => {
  const { userId, client } = await requireUser(req);
  await enforceRateLimit(`profile-instances:delete:${userId}`, 20, 60);
  const profileId = new URL(req.url).searchParams.get("profileId");
  if (!profileId) throw new HttpError(400, "bad_request", "profileId is required.");
  // Legacy flags re-synthesize on read; direct delete would silently reappear.
  if ((await legacyBackedProfileIds(client, userId)).has(profileId)) {
    throw new HttpError(409, "legacy_flag", "Turn this off in your food preferences.");
  }
  await deleteAccountProfileInstance(client, userId, profileId);
  if (profileAffectsPace(profileId)) await recomputeAfterHoldChange(client, userId, "instances");
  return { ok: true };
});
