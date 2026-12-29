import type { SupabaseClient } from "@supabase/supabase-js";
import { loadSuggestionEvidence, suggestionItemsVerdict, type SuggestionEvidence, type SuggestionEvidencePort } from "@/lib/coach/suggest-policy";
import { dbFood } from "@/lib/food-db";
import { baseFoodName } from "@/lib/foods/base-name";
import { deriveItem } from "@/lib/foods/universe/derive";
import { universeEntry } from "@/lib/foods/universe/manifest";
import { avoidFamilies, universeVerdict } from "@/lib/foods/world/admission";
import { tasteProfile, TASTE_VERSION, TASTE_WINDOW_DAYS, type TasteProvenance } from "@/lib/meals/taste";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { HttpError } from "@/lib/server/auth";
import { readAvoidList, readAvoidMarks, type AvoidList } from "@/lib/server/avoid-list";
import { getRuleReviewStatus } from "@/lib/server/constraints";
import { readMixedDishInputs } from "@/lib/server/mixed-dish-inputs";
import { readPolicyProfile, type PolicyProfile } from "@/lib/server/policy-profile";
import { readTasteHistory, type HistoryChoice, type HistoryItem, type IdentityReps, type MixedDishInputs, type TasteHistory } from "@/lib/server/taste-history";
import { uniqSorted } from "@/lib/server/taste-shared";

const TASTE_LIMIT = 50, REF_BATCH = 100;
export type TastePorts = {
  reviewRequired: (client: SupabaseClient, userId: string) => Promise<boolean>;
  policy: (client: SupabaseClient, userId: string, asOf: Date) => Promise<{ profile: PolicyProfile; rev: number }>;
  avoid: (client: SupabaseClient, userId: string) => Promise<AvoidList>;
  evidence: SuggestionEvidencePort; mixedDishInputs: MixedDishInputs;
};
/** The Avoid list with its name-only marks, so a food avoided by name counts for nothing. */
async function readAvoid(client: SupabaseClient, userId: string): Promise<AvoidList> {
  const [list, marks] = await Promise.all([readAvoidList(client, userId), readAvoidMarks(client, userId)]);
  return { refIds: list.refIds, names: [...list.names, ...marks] };
}
export const DEFAULT_TASTE_PORTS: TastePorts = {
  reviewRequired: async (client, userId) => (await getRuleReviewStatus(client, userId)).required,
  policy: (client, userId, asOf) => readPolicyProfile(client, userId, asOf),
  avoid: readAvoid, evidence: loadSuggestionEvidence, mixedDishInputs: readMixedDishInputs,
};
export type AdmittedHistory = { items: HistoryItem[]; choices: HistoryChoice[]; admitted: Set<string>; rulesRevision: number };
export type TasteJudge = {
  refAllowed: (foodRefId: string) => boolean; refAvoided: (foodRefId: string) => boolean;
  universeOk: (id: string) => boolean; familyOk: (key: string) => boolean;
  avoidFamilies: ReadonlySet<string>; evidenceReady: boolean; rulesRevision: number;
};
export type TasteItem = {
  key: string; name: string; days180: number; lastOn: string; favored: boolean; favorable: boolean;
  h: number; q: number; provenance: TasteProvenance;
};
export type TasteResponse = {
  version: typeof TASTE_VERSION; asOf: string; windowDays: number; m: number; episodes: number;
  rulesRevision: number; items: TasteItem[];
};
export type FavorableKeys = (history: TasteHistory, keys: string[]) => Promise<Set<string>>;

const judgedRefs = (reps: IdentityReps | undefined): string[] =>
  [...((reps?.refIds.size ? reps.refIds : reps?.favoredRefIds) ?? [])];
/** Sorted unique refs an identity is judged on (shared with Favor). */
export const favorKeyRefs = (history: TasteHistory, key: string): string[] =>
  uniqSorted(judgedRefs(history.reps.get(key)));

async function refEvidence(ports: TastePorts, userId: string, refIds: string[], profile: PolicyProfile): Promise<SuggestionEvidence> {
  const options = { needsNoCook: false, facets: profileRuleFacets(profile.profileRules) };
  const merged: SuggestionEvidence = { status: "ready", preferenceFlags: [], byIdentity: {} };
  for (let i = 0; i < refIds.length || i === 0; i += REF_BATCH) {
    const ev = await ports.evidence(userId, refIds.slice(i, i + REF_BATCH).map((foodRefId) => ({ foodRefId, catalogFoodRevisionId: null })) as never, options);
    if (ev.status !== "ready") return { status: "unavailable", preferenceFlags: [], byIdentity: {} };
    merged.preferenceFlags = ev.preferenceFlags;
    Object.assign(merged.byIdentity, ev.byIdentity);
  }
  return merged;
}

function familiesOf(key: string, reps: IdentityReps | undefined): string[] {
  const names = [...(reps?.names ?? [])];
  if (key.startsWith("f:")) names.push(key.slice(2));
  if (reps?.universeId) names.push(dbFood(reps.universeId)?.name ?? "");
  return names.map(baseFoodName).filter(Boolean);
}

/** Evaluates current deterministic policy verdicts (shared by taste admission and Favor). */
export async function tasteJudge(
  client: SupabaseClient, userId: string, history: TasteHistory, refIds: string[], now: Date, ports: TastePorts,
): Promise<TasteJudge> {
  if (await ports.reviewRequired(client, userId)) {
    throw new HttpError(409, "rule_review_required", "Review your existing food rules in Settings before getting meal suggestions.");
  }
  const [{ profile, rev }, avoid] = await Promise.all([ports.policy(client, userId, now), ports.avoid(client, userId)]);
  const families = avoidFamilies(avoid.names), avoidRefs = new Set(avoid.refIds);
  const evidence = await refEvidence(ports, userId, uniqSorted(refIds), profile);
  const refOk = new Map<string, boolean>(), rules = { profile, preferenceFlags: evidence.preferenceFlags, avoidFamilies: families };
  const refAllowed = (foodRefId: string) => {
    let ok = refOk.get(foodRefId);
    if (ok === undefined) {
      ok = !avoidRefs.has(foodRefId) && evidence.status === "ready"
        && suggestionItemsVerdict([{ foodRefId, catalogFoodRevisionId: null, verdict: "allowed" }], evidence, profile, false).outcome === "allowed";
      refOk.set(foodRefId, ok);
    }
    return ok;
  };
  const universeOk = (id: string) => {
    const entry = universeEntry(id), item = entry ? deriveItem(entry) : null;
    return evidence.status === "ready" && item !== null && universeVerdict(rules, item).verdict === "allowed";
  };
  return { refAllowed, refAvoided: (id) => avoidRefs.has(id), universeOk,
    familyOk: (key) => !familiesOf(key, history.reps.get(key)).some((f) => families.has(f)),
    avoidFamilies: families, evidenceReady: evidence.status === "ready", rulesRevision: rev };
}

/** Keeps only rows whose identity, gate families, dish refs, and resolved refs are currently allowed. */
export async function admitHistory(
  client: SupabaseClient, userId: string, history: TasteHistory, now: Date, ports: TastePorts,
): Promise<AdmittedHistory> {
  const allRefs = [...history.items, ...history.choices].flatMap((r) => [...r.refIds, ...(r.dishRefIds ?? [])])
    .concat([...history.reps.values()].flatMap(judgedRefs));
  const { refAllowed, universeOk, familyOk, rulesRevision } = await tasteJudge(client, userId, history, allRefs, now, ports);
  // Branch on `resolution`, never on whether `refIds` is empty, so ref-free legacy rows cannot bypass checks.
  const rowOk = (row: HistoryItem | HistoryChoice) => {
    if (!familyOk(row.identity.key) || !(row.gates ?? []).every(familyOk) || !(row.dishRefIds ?? []).every(refAllowed)) return false;
    if (row.resolution === "resolved") return row.refIds.length > 0 && row.refIds.every(refAllowed);
    if (row.resolution !== "ref_free") return false;
    if (row.identity.match === "universe") return universeOk(row.identity.key.slice(2));
    const refs = judgedRefs(history.reps.get(row.identity.key));
    return refs.length > 0 && refs.every(refAllowed);
  };
  const items = history.items.filter(rowOk), choices = history.choices.filter(rowOk);
  return { items, choices, admitted: new Set([...items, ...choices].map((r) => r.identity.key)), rulesRevision };
}

export async function computeTaste(
  client: SupabaseClient, userId: string, today: string,
  ports: TastePorts = DEFAULT_TASTE_PORTS, now: Date = new Date(), favorable: FavorableKeys = async () => new Set(),
): Promise<{ history: TasteHistory; response: TasteResponse }> {
  const history = await readTasteHistory(client, userId, today, ports.mixedDishInputs);
  const { items: counted, choices, admitted, rulesRevision } = await admitHistory(client, userId, history, now, ports);
  const profile = tasteProfile({ today, items: counted, choices, admitted });
  const rows = profile.identities.filter((r) => r.days180 > 0 && r.lastOn !== null).slice(0, TASTE_LIMIT);
  const offered = await favorable(history, rows.map((r) => r.key));
  const items = rows.map((r): TasteItem => ({
    key: r.key, name: r.name, days180: r.days180, lastOn: r.lastOn as string,
    favored: history.favored.has(r.key), favorable: offered.has(r.key), h: r.h, q: r.q, provenance: r.provenance,
  }));
  return { history, response: { version: TASTE_VERSION, asOf: today, windowDays: TASTE_WINDOW_DAYS, m: profile.m,
    episodes: profile.episodes, rulesRevision, items } };
}

export const accountTaste = async (
  client: SupabaseClient, userId: string, today: string,
  ports: TastePorts = DEFAULT_TASTE_PORTS, now: Date = new Date(), favorable: FavorableKeys = async () => new Set(),
): Promise<TasteResponse> => (await computeTaste(client, userId, today, ports, now, favorable)).response;
