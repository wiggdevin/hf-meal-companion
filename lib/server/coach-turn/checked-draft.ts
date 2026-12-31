/** The preview of a reply for an account with food rules: whole sentences, each shown after the food check that the finished reply gets as well. */
import { draftNamesBlocked, draftsCheckedFor } from "@/lib/coach/draft-guard";
import { besideDraft, draftOf, finishedPart } from "@/lib/coach/draft-text";
import { coachActionWireSchemaFor } from "@/lib/coach/actions";
import type { FoodHit } from "@/lib/coach/executors";
import { mergeFoodEvidence } from "@/lib/coach/food-evidence";
import { withoutListMarkMirrors } from "@/lib/coach/list-mark-confirmation";
import { withoutShoppingMirrors } from "@/lib/coach/shopping-confirmation";
import type { RawSuggestion } from "@/lib/coach/turn";
import type { DietEvidence } from "@/lib/policy/diet-evidence";
import { draftStream, previewOf, SILENT, type DraftSink, type DraftStream } from "@/lib/server/coach-turn/draft";
import type { TurnKit } from "@/lib/server/coach-turn/kit";
import { scanReply, type ModelState } from "@/lib/server/coach-turn/model-state";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { checkReplyLive, type ReplyCheckPorts } from "@/lib/server/reply-check";

/** The food check for the words so far. `raw`: the step as it is written so far, with the cards that come with them. True: all of them may be shown. */
export type DraftCheck = (text: string, raw: string) => Promise<boolean>;

/** What `check` has passed is what shows, to the letter. When a later sentence does not pass, the words go away and the finished reply says why. */
export function sentenceStream(sink: DraftSink, check: DraftCheck): DraftStream {
  let round = 0, shown = "", read = "", step = "", next: string | null = null, busy = false, stopped = false, closed = false;
  const send = (text: string) => {
    if (text === shown) return;
    shown = text;
    try { sink(text); } catch { /* closed stream */ }
  };
  // One check at a time. While it runs the reply grows, and the next check reads all of it.
  const work = async () => {
    if (busy) return;
    busy = true;
    while (next !== null && !closed) {
      const text = next, of = round;
      next = null;
      const passed = await check(text, step).catch(() => false);
      if (closed || of !== round) continue;
      if (passed) { send(text); continue; }
      stopped = true; next = null; send("");
    }
    busy = false;
  };
  const reset = () => { round += 1; read = ""; next = null; stopped = false; if (!closed) send(""); };
  return {
    onText: (raw) => {
      if (raw === "") { reset(); return; }
      const written = draftOf(raw);
      if (!written || closed || stopped) return;
      const text = previewOf(finishedPart(written));
      if (text === "" || text === read) return;
      read = next = text; step = raw;
      void work();
    },
    reset, flush: () => {}, close: () => { closed = true; next = null; },
  };
}

/** A question with more sentences than this gets no preview. */
const MAX_ASKED = 5;
/** The same food is looked up once for one reply, however many of its sentences name it, unless the read failed. The finished reply is checked with reads of its own. */
function readOnce(ports: ReplyCheckPorts): ReplyCheckPorts & Required<Pick<ReplyCheckPorts, "hasAvoidFoods">> {
  const hits = new Map<string, Promise<FoodHit[]>>(), facts = new Map<string, Promise<DietEvidence | undefined>>();
  let avoids: Promise<boolean> | undefined;
  const read = ports.foodEvidence;
  return {
    ...ports,
    hasAvoidFoods: async (userId) => {
      const found = avoids ??= ports.hasAvoidFoods?.(userId) ?? Promise.resolve(true);
      found.catch(() => { avoids = undefined; });
      return found;
    },
    searchFoods: async (userId, query, limit) => {
      const found = hits.get(query) ?? ports.searchFoods(userId, query, limit);
      hits.set(query, found); found.catch(() => hits.delete(query));
      return found;
    },
    ...(read ? { foodEvidence: async (userId, foods) => {
      const key = (food: (typeof foods)[number]) => `${food.foodRefId} ${food.catalogFoodRevisionId}`, fresh = foods.filter((food) => !facts.has(key(food)));
      const found = fresh.length ? read(userId, fresh) : null;
      if (found) for (const food of fresh) {
        const fact = found.then((all) => all.get(food.foodRefId));
        facts.set(key(food), fact); fact.catch(() => facts.delete(key(food)));
      }
      const known = await Promise.all(foods.map(async (food) => [food.foodRefId, await facts.get(key(food))] as const));
      return new Map(known.flatMap(([id, fact]) => fact ? [[id, fact] as const] : []));
    } } : {}),
  };
}

/**
 * The check of a finished reply (`reply.ts`), with the cards and the shopping list that come with it: a name on a card is looked up there too. What this
 * turn logged or read from the plan excuses no food, because the reply can still change. "Yes, that is fine" names no food, so the question has to
 * pass too. Its check runs while the model still thinks.
 */
function foodCheck(turn: OpenTurn, kit: TurnKit, state: ModelState): DraftCheck {
  const action = coachActionWireSchemaFor(turn.clock.date);
  const passes = async (text: string, cards: readonly RawSuggestion[] = [], pending: readonly { kind: string }[] = []) => {
    const evidence = mergeFoodEvidence(state.evidence, kit.foodEvidence);
    if (draftNamesBlocked(text, kit.profile, evidence)) return false;
    const bare = { ...state, planReads: [], actions: [], draft: null, logPolicyNotices: [] };
    const named = withoutListMarkMirrors(withoutShoppingMirrors(cards, pending), pending);
    const checked = await checkReplyLive({ text, adviceText: text, named, draft: null, actions: [], evidence, profile: kit.profile }, scanReply(turn, kit, bare, text, named, [], undefined, pending).scan);
    return !checked.replaced && checked.content === text;
  };
  // Each sentence by itself, because one check looks up a few words only: "I had a long day at work. Can I have the satay tonight?".
  const asked = turn.question.split(/(?<=[.!?])\s+|\n+/).filter((said) => said.trim() !== "");
  const question = asked.length > MAX_ASKED ? Promise.resolve(false) : Promise.all(asked.map((said) => passes(said))).then((all) => all.every(Boolean), () => false);
  return async (text, raw) => {
    const beside = besideDraft(raw);
    if (!beside || !(await question)) return false;
    const pending = beside.actions.flatMap((a) => { const read = action.safeParse(a); return read.success ? [read.data as { kind: string }] : []; });
    return passes(text, beside.suggestions as RawSuggestion[], pending);
  };
}

/** Nothing shows until it is known which preview this account gets. */
function onceKnown(chosen: Promise<DraftStream>): DraftStream {
  let stream: DraftStream | null = null, latest = "", closed = false;
  void chosen.then((one) => { if (closed) return; stream = one; if (latest !== "") one.onText(latest); });
  return {
    onText: (raw) => { if (stream) stream.onText(raw); else latest = raw; },
    reset: () => { latest = ""; stream?.reset(); },
    flush: () => stream?.flush(), close: () => { closed = true; stream?.close(); },
  };
}

export function previewStream(turn: OpenTurn, kit: TurnKit, state: ModelState): DraftStream {
  const sink = turn.deps.draft;
  if (!sink) return SILENT;
  const replyPorts = readOnce(kit.replyPorts), sentences = () => sentenceStream(sink, foodCheck(turn, { ...kit, replyPorts }, state));
  if (draftsCheckedFor(kit.profile, kit.dietFlags)) return sentences();
  const words = () => draftStream(sink, kit.profile, () => mergeFoodEvidence(state.evidence, kit.foodEvidence));
  return onceKnown(replyPorts.hasAvoidFoods(turn.userId).then((avoids) => avoids ? sentences() : words(), sentences));
}
