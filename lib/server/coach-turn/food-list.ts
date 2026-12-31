/** "What's on my Avoid list?": the list as the account holds it, without a model. A model answer that names an avoided food is held back. */
import { foodListsAsked, type FoodListName } from "@/lib/coach/food-list-ask";
import { BY_APP } from "@/lib/provenance";
import { foodLists, type FoodLists } from "@/lib/server/coach-context";
import { errMsg } from "@/lib/server/coach-helpers";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import { validatedBlocks, type TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";

const LABEL: Record<FoodListName, string> = { avoid: "Avoid", eats: "Favored" };
const EMPTY: Record<FoodListName, string> = {
  avoid: "Nothing is on your Avoid list. Tell me a food to leave out, and I put it there.",
  eats: "Nothing is on your Favored list. Tell me a food that you like, and I put it there.",
};

function listed(list: FoodListName, lists: FoodLists): string {
  const names = lists[list], more = list === "avoid" ? lists.avoidMore : lists.eatsMore, count = names.length + more;
  const all = list === "avoid" ? lists.allAvoided !== null : lists.favoredComplete !== false;
  const unread = "I could not read every name, so there can be more.";
  if (!count) return all ? EMPTY[list] : `I could not read your ${LABEL[list]} list just now. Try again, or open your foods.`;
  return [`${count === 1 ? "1 food is" : `${count} foods are`} on your ${LABEL[list]} list:`, ...[...names].sort((a, b) => a.localeCompare(b, "en")).map((name) => `• ${name.replace(/\s+/g, " ")}`),
    ...(more ? [`And ${more} more. Your foods page has them all.`] : []), ...(all ? [] : [unread])].join("\n");
}

export async function readOutFoodLists(turn: OpenTurn): Promise<TurnOutcome | null> {
  const { client, userId, question, req, newId } = turn, asked = question === req.text && !req.historySourceThreadId ? foodListsAsked(question) : [];
  if (!asked.length) return null;
  // On the recipes page, in the plan and on a meal, "show my favorites" is a wish for a meal. "My Favored list" is the list.
  if ((req.surface || req.scope?.kind === "component") && asked.includes("eats") && !/\blists?\b/i.test(question)) return null;
  const lists = await beforeDeadline(() => foodLists(client, userId), turn.replyDeadlineAt)
    .catch((error: unknown) => { console.error("coach food list failed", { error: errMsg(error) }); return null; });
  const content = lists === LATE || lists === null ? "I could not read your food lists just now. Try again, or open your foods." : asked.map((list) => listed(list, lists)).join("\n\n");
  const blocks = validatedBlocks({ kind: "ui", v: 1, id: newId(), root: { type: "card", children: [{ type: "link", page: asked[0] === "avoid" ? "avoids" : "foods" }] } });
  return {
    kind: "fast_path", content, messages: "full", provenance: BY_APP, telemetry: async () => undefined,
    toolCalls: { calls: [], actions: [], suggestions: [], composed: [], blocks, fastPath: true },
    body: { suggestions: [], actions: [], draft: null, composed: [], fastPath: true, deflected: false, toolsUsed: [],
      model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 } },
  };
}
