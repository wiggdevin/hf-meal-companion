/** Pure bridge from taste evidence, priors, cuisines, and substitute edges to `pref-2` food keys. */
import { baseFoodName } from "@/lib/foods/base-name";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { priorScores, type AccountPrior } from "@/lib/foods/universe/prior";
import type { SubstituteGraph } from "@/lib/foods/universe/substitutes";
import type { CuisineKey } from "@/lib/foods/universe/vocabulary";
import type { Part } from "@/lib/meals/parts";
import type { FoodSignals, PreferenceFood, PreferenceInput, SubstituteNeighbour, Tier } from "@/lib/meals/preference";
import type { TasteResult } from "@/lib/meals/taste";
import { identityOf } from "@/lib/meals/taste-identity";
import type { TasteDislike } from "@/lib/profile/taste";

export type PoolFact = { id: string; name: string; key: string; universeId: string | null; refIds: readonly string[]; favored: boolean };
export type IdentityRefs = ReadonlyMap<string, { refIds: ReadonlySet<string>; favoredRefIds: ReadonlySet<string>; universeId: string | null }>;
export type TasteContext = {
  profile: Pick<TasteResult, "m" | "identities">; identities: IdentityRefs; dislikes: readonly TasteDislike[];
  cuisines: readonly CuisineKey[]; prior: AccountPrior; universeParts: Readonly<Record<string, readonly Part[]>>; graph: SubstituteGraph | null;
};

const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function identitiesOf(food: PoolFact, identities: IdentityRefs): string[] {
  if (food.universeId) return [`u:${food.universeId}`];
  const out = new Set<string>();
  for (const [key, reps] of identities) if (food.refIds.some((ref) => reps.refIds.has(ref) || reps.favoredRefIds.has(ref))) out.add(key);
  const named = identityOf({ name: food.name });
  if (named) out.add(named.key);
  return [...out].sort(byCode);
}
const dislikedBy = (dislikes: readonly TasteDislike[], names: readonly string[], universeIds: readonly string[]) => {
  const families = new Set(names.map(baseFoodName).filter(Boolean));
  const tags = new Set(universeIds.flatMap((id) => universeEntry(id)?.sensory ?? []));
  return dislikes.some((k) => (k.startsWith("f:") ? families.has(baseFoodName(k.slice(2))) : tags.has(k.slice(2) as never)));
};
const tiersOf = (universeIds: readonly string[], cuisines: readonly CuisineKey[]): Tier[] => {
  const tiers = new Set<Tier>();
  for (const id of universeIds) { const e = universeEntry(id); for (const c of cuisines) if (e?.tiers[c]) tiers.add(e.tiers[c]!); }
  return [...tiers].sort(byCode);
};

export function preferenceInputFor(pool: readonly PoolFact[], context: TasteContext): PreferenceInput {
  const byIdentity = new Map(context.profile.identities.map((r) => [r.key, r]));
  const priors = priorScores(context.prior.prior, context.prior.cohort, context.universeParts);
  const groups = new Map<string, PoolFact[]>(), keyOfUniverse = new Map<string, string>(), edgesFrom = new Map<string, { to: string; sub: number }[]>();
  for (const f of [...pool].sort((a, b) => byCode(a.key, b.key) || byCode(a.id, b.id))) groups.set(f.key, [...(groups.get(f.key) ?? []), f]);
  for (const f of pool) if (f.universeId && !keyOfUniverse.has(f.universeId)) keyOfUniverse.set(f.universeId, f.key);
  for (const e of context.graph?.edges ?? []) edgesFrom.set(e.from, [...(edgesFrom.get(e.from) ?? []), { to: e.to, sub: e.sub }]);
  const foods: PreferenceFood[] = [];
  for (const [key, members] of groups) {
    const memberIds = members.map((f) => ({ f, ids: identitiesOf(f, context.identities) }));
    const identityKeys = [...new Set(memberIds.flatMap((m) => m.ids))].sort(byCode);
    const universeIds = [...new Set(memberIds.flatMap(({ f, ids }) => (f.universeId ? [f.universeId] : ids.filter((k) => k.startsWith("u:")).map((k) => k.slice(2)))))].sort(byCode);
    const counted = identityKeys.map((id) => byIdentity.get(id)).filter((r) => r !== undefined);
    const eaten = Math.max(0, ...counted.map((r) => r.h)), chosen = Math.max(0, ...counted.map((r) => r.q));
    const signals: FoodSignals = {
      ...(members.some((f) => f.favored) ? { favored: true } : {}),
      ...(dislikedBy(context.dislikes, members.map((f) => f.name), universeIds) ? { disliked: true } : {}),
      ...(eaten > 0 ? { eaten } : {}), ...(chosen > 0 ? { chosen } : {}),
    };
    const prior = universeIds.map((id) => priors[id]).find((v) => typeof v === "number" && v !== 0);
    const neighbours: SubstituteNeighbour[] = universeIds.flatMap((id) => (edgesFrom.get(id) ?? []).flatMap((e) => { const to = keyOfUniverse.get(e.to); return to && to !== key ? [{ key: to, k: e.sub }] : []; }));
    const cuisineTiers = tiersOf(universeIds, context.cuisines);
    foods.push({ key, ...(prior !== undefined ? { prior } : {}), ...(Object.keys(signals).length ? { signals } : {}), ...(cuisineTiers.length ? { cuisineTiers } : {}), ...(neighbours.length ? { neighbours } : {}) });
  }
  return { episodes: context.profile.m, foods };
}
