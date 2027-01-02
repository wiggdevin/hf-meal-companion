// Code builds and sizes suggestion candidates; Jev only ranks the policy-clean shortlist.
import { suggestPayload } from "@/lib/ai/payloads";
import { systemOne as callSystemOne } from "@/lib/ai/typesafe";
import { NOTHING_LEFT, type ComposePorts, type ComposedMeal } from "@/lib/coach/compose";
import type { MealMacros } from "@/lib/coach/compose-size";
import type { MealClockPorts } from "@/lib/coach/meal-type";
import { buildCandidates, fitScore, fitsNote, NO_SAVED_FOODS, NO_TARGET, type SuggestionCandidate } from "@/lib/coach/suggest-candidates";
import { asksForNoCook, filterSuggestionCandidates, loadSuggestionEvidence, type SuggestionEvidencePort } from "@/lib/coach/suggest-policy";
import { choiceTier, rankCandidates, rankingState, suggestionRank, type JevAnswers, type JevPort } from "@/lib/coach/suggest-rank";
import { LABELS_HIDDEN_MESSAGE, NOTHING_LEFT_MESSAGE, NO_MEAL_FIT_MESSAGE, NO_SAVED_FOODS_MESSAGE, NO_SNACK_FIT_MESSAGE,
  NO_TARGET_SUGGEST_MESSAGE, REQUIRES_PREPARATION_MESSAGE, RULE_REVIEW_SUGGEST_MESSAGE,
  SUGGEST_TIMEOUT_MESSAGE } from "@/lib/coach/suggest-messages";
import type { FoodHit, SuggestInput } from "@/lib/coach/executors";
import { proteinKind } from "@/lib/meals/parts";
import type { FocusRanking } from "@/lib/meals/plate";
import { focusNameKey } from "@/lib/shopping/focus";
import type { ConstraintProfile } from "@/lib/policy/constraints";
import { profileRuleFacets } from "@/lib/policy/profiles/account-rules";
import { BY_APP, byJev } from "@/lib/provenance";
import type { PoolInputs } from "@/lib/coach/suggest-pool";
import type { OnHandEntry } from "@/lib/coach/suggest-shape";

export type { SuggestInput } from "@/lib/coach/executors";
export { fitScore, suggestionRank };
export type SuggestPorts = ComposePorts & MealClockPorts & {
  userId: string; profile: ConstraintProfile;
  ownFood?: (userId: string, name: string, signal?: AbortSignal) => Promise<FoodHit | null>;
  target: (input: SuggestInput) => Promise<MealMacros | null>; systemOne?: JevPort;
  suggestionEvidence?: SuggestionEvidencePort; pendingSlots?: () => Promise<{ slot: string; label: string }[]>;
  eatsAnchors?: (userId: string) => Promise<string[]>;
  ruleReviewRequired?: (userId: string, signal?: AbortSignal) => Promise<boolean>;
  ideasPool?: (userId: string) => Promise<PoolInputs>;
  onHand?: (userId: string) => Promise<OnHandEntry[]>; jevDeadlineMs?: number;
};

export const SUGGEST_BUDGET_MS = 8_000, SUGGEST_SHORTLIST_MAX = 8, SUGGEST_SHORTLIST_MIN = 5, SUGGEST_BUILD_BUDGET_MS = 5_000;
export type SuggestionResult = ComposedMeal[] & { partial?: true; message?: string; offer?: "add_items" };

export async function suggestOptions<T extends SuggestPorts>(input: SuggestInput, ports: T): Promise<SuggestionResult> {
  const startedAt = Date.now(), controller = new AbortController(), buildController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, SUGGEST_BUDGET_MS);
  const buildTimer = setTimeout(() => buildController.abort(), SUGGEST_BUILD_BUDGET_MS);
  const signal = controller.signal;
  try {
    if (ports.ruleReviewRequired && await abortable(ports.ruleReviewRequired(ports.userId, signal), signal)) return messageResult(RULE_REVIEW_SUGGEST_MESSAGE);
    let focusRead: Promise<FocusRanking | undefined> | null = null;
    const focusOnce = () => (focusRead ??= (ports.focus?.(ports.userId) ?? Promise.resolve(undefined)).catch(() => undefined));
    const built = await buildCandidates(input, ports.focus ? { ...ports, focus: focusOnce } : ports, buildController.signal, abortable, isAbort);
    if (built === NOTHING_LEFT) return messageResult(NOTHING_LEFT_MESSAGE);
    if (built === NO_SAVED_FOODS) return messageResult(NO_SAVED_FOODS_MESSAGE);
    if (built === NO_TARGET) return messageResult(NO_TARGET_SUGGEST_MESSAGE);
    if (built.notice && !built.candidates.length) return messageResult(built.notice, built.offer);
    const noticed = <R extends SuggestionResult>(r: R): R => (built.notice && !r.message ? decorate(r, built.notice, built.offer, r.partial) : r);
    const { requested, pendingSlots } = built, needsNoCook = asksForNoCook(input.wish);
    // Pool candidates are already admitted, but carry no per-item prep-state evidence, so no-cook fails closed.
    const filtered = built.openWorld
      ? { candidates: needsNoCook ? [] : built.candidates, blocked: 0, unverified: 0, requiresPreparation: needsNoCook ? built.candidates.length : 0 }
      : filterSuggestionCandidates(built.candidates, await abortable((ports.suggestionEvidence ?? loadSuggestionEvidence)(
        ports.userId, built.candidates.flatMap((c) => c.meal.items), { needsNoCook, facets: profileRuleFacets(ports.profile.profileRules) },
      ), signal), ports.profile, needsNoCook);
    const focus = ports.focus ? await abortable(focusOnce(), signal) : undefined;
    const candidates = focus ? filtered.candidates.map((c) => ({
      ...c, coverage: focus.coverageOf(c.meal.items.map((item) => ({ key: focusNameKey(item.name), kcal: item.macros.kcal }))),
    })) : filtered.candidates;
    const withSlots = (meal: ComposedMeal): ComposedMeal => ({ ...meal, ...(pendingSlots ? { pendingSlots } : {}) });
    const ordered = formulaOrder(candidates);
    const fitOrdered = ordered.slice(0, requested).map(({ meal }) => ({ ...withSlots(meal), rankNote: fitsNote(meal), provenance: BY_APP }));
    const hasUnverified = filtered.unverified + built.hiddenUnverified > 0;
    const noFitMessage = () => (input.kind === "snack" ? NO_SNACK_FIT_MESSAGE : NO_MEAL_FIT_MESSAGE);
    if (!candidates.length && hasUnverified && !(needsNoCook && filtered.requiresPreparation > 0)) return messageResult(LABELS_HIDDEN_MESSAGE);
    if (timedOut || (built.interrupted && !candidates.length)) return partialResult(fitOrdered);
    if (!candidates.length) return messageResult(needsNoCook && filtered.requiresPreparation > 0 ? REQUIRES_PREPARATION_MESSAGE : hasUnverified ? LABELS_HIDDEN_MESSAGE : noFitMessage());

    // Only permute shortlisted Jev-eligible slots; overflow and ineligible plates keep their formula positions.
    const shortlistIndices = ordered.flatMap((c, i) => (c.jevEligible !== false ? [i] : [])).slice(0, SUGGEST_SHORTLIST_MAX);
    const shortlistSlots = new Set(shortlistIndices), shortlist = shortlistIndices.map((i) => ordered[i]);
    const remainingMs = Math.min(Math.max(1, SUGGEST_BUDGET_MS - (Date.now() - startedAt)), ports.jevDeadlineMs ?? Infinity);
    const answers = shortlist.length >= SUGGEST_SHORTLIST_MIN
      ? await askJev(input, ports, shortlist, pendingSlots, remainingMs, signal) : null;
    if (timedOut) return partialResult(fitOrdered);
    const rankedShortlist = rankCandidates(shortlist, answers, input.kind);
    let nextRanked = 0;
    const merged = ordered.flatMap((candidate, i) => shortlistSlots.has(i)
      ? (nextRanked < rankedShortlist.length ? [rankedShortlist[nextRanked++]] : (nextRanked++, []))
      : [{ candidate, reason: fitsNote(candidate.meal), jevRanked: false }]);
    if (focus) merged.sort((a, b) => choiceTier(b.candidate) - choiceTier(a.candidate) || (b.candidate.coverage ?? 0) - (a.candidate.coverage ?? 0));
    const selected = (focus || input.wish?.trim() ? merged : differentFirst(merged, input.plateTitles)).slice(0, requested).map(({ candidate, reason, jevRanked }) => ({
      ...withSlots(candidate.meal), rankNote: reason, provenance: jevRanked ? byJev("suggest-options") : BY_APP,
    }));
    if (built.interrupted && selected.length < requested) return partialResult(selected);
    if (!selected.length) return messageResult(hasUnverified ? LABELS_HIDDEN_MESSAGE : noFitMessage());
    if (selected.length < requested) {
      const note = hasUnverified ? LABELS_HIDDEN_MESSAGE : `${selected.length} of ${requested} fit your remaining macros`;
      return noticed(selected.map((meal, i) => (i === 0 ? { ...meal, shortfallNote: note } : meal)) as SuggestionResult);
    }
    return noticed(selected as SuggestionResult);
  } catch (error) { if (isAbort(error) || timedOut) return partialResult([]); throw error; }
  finally { clearTimeout(timer); clearTimeout(buildTimer); }
}

async function askJev(
  input: SuggestInput, ports: SuggestPorts, shortlist: SuggestionCandidate[],
  pendingSlots: { slot: string; label: string }[] | undefined, remainingMs: number, signal: AbortSignal,
): Promise<JevAnswers | null> {
  const ask: JevPort = ports.systemOne ?? ((payload, options) => callSystemOne(payload, options));
  const jevController = new AbortController(), onOuterAbort = () => jevController.abort();
  signal.addEventListener("abort", onOuterAbort, { once: true });
  const jevTimer = setTimeout(() => jevController.abort(), remainingMs);
  try {
    return await abortable(ask(suggestPayload(rankingState(input, shortlist, pendingSlots), input.kind), {
      userId: ports.userId, deadlineMs: remainingMs, signal: jevController.signal, noRetry: true,
    }), jevController.signal);
  } catch (error) {
    if (!isAbort(error)) console.warn("[suggest] Jev ranking failed; formula order", { error: error instanceof Error ? error.name : "unknown" });
    return null;
  } finally { clearTimeout(jevTimer); signal.removeEventListener("abort", onOuterAbort); }
}

function formulaOrder(candidates: readonly SuggestionCandidate[]): SuggestionCandidate[] {
  const rankOf = (c: SuggestionCandidate) => suggestionRank(c.fit, undefined, c.pairing ?? c.meal.pairing, c.place);
  return [...candidates].sort((a, b) => choiceTier(b) - choiceTier(a)
    || (b.coverage ?? 0) - (a.coverage ?? 0) || rankOf(b) - rankOf(a) || b.fit - a.fit || a.index - b.index);
}
/** Three choices are three different meals: among the ones that suit the meal, a second plate with the same kind of protein comes last.
 * The plan sheet shows only what fits, so there a plate that is merely close comes after all of those. */
function differentFirst<R extends { candidate: SuggestionCandidate }>(rows: readonly R[], onlyFits = false): R[] {
  const had = new Set<string>(), good = (row: R) => choiceTier(row.candidate) >= 2;
  const level = (row: R) => (!good(row) ? 0 : onlyFits && !row.candidate.meal.fitsTarget ? 1 : 2), ordered = [...rows].sort((a, b) => level(b) - level(a));
  const again = new Set(ordered.filter((row) => {
    const main = row.candidate.meal.items.find((item) => item.part === "anchor"), kind = main ? proteinKind(main) : "";
    return good(row) && (had.has(kind) || !had.add(kind));
  }));
  return ordered.sort((a, b) => level(b) - level(a) || Number(again.has(a)) - Number(again.has(b)));
}
function decorate<R extends SuggestionResult>(cards: ComposedMeal[], message: string, offer?: "add_items", partial?: true): R {
  const result = [...cards] as R;
  if (partial) result.partial = true;
  if (offer) Object.defineProperty(result, "offer", { value: offer, enumerable: cards.length > 0 });
  Object.defineProperty(result, "message", { value: message, enumerable: cards.length > 0 });
  Object.defineProperty(result, "toJSON", { value: () => ({ cards: [...result], message, ...(offer ? { offer } : {}), ...(partial ? { partial: true } : {}) }) });
  return result;
}
const messageResult = (message: string, offer?: "add_items"): SuggestionResult => decorate([], message, offer);
const partialResult = (cards: ComposedMeal[]): SuggestionResult => {
  const message = !cards.length ? SUGGEST_TIMEOUT_MESSAGE : `Here are the ${cards.length} I could build in time — ask again for more.`;
  return decorate(cards.map((m, i) => (i === 0 ? { ...m, shortfallNote: message } : m)), message, undefined, true);
};
const abortError = () => Object.assign(new Error("suggestion budget expired"), { name: "AbortError" });
const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((v) => { signal.removeEventListener("abort", onAbort); resolve(v); }, (e: unknown) => { signal.removeEventListener("abort", onAbort); reject(e); });
  });
}
