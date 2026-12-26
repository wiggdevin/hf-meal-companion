/** "What reminders do I have?": the list, in their own words and without a model. */
import { asksForList } from "@/lib/coach/reminder-change";
import { asksWhenMedicine } from "@/lib/coach/reminder-medicine";
import { whenOf } from "@/lib/reminders/types";
import { BY_APP } from "@/lib/provenance";
import { errMsg } from "@/lib/server/coach-helpers";
import { beforeDeadline, LATE } from "@/lib/server/coach-turn/deadline";
import type { TurnOutcome } from "@/lib/server/coach-turn/outcome";
import type { OpenTurn } from "@/lib/server/coach-turn/types";
import { localDateIn } from "@/lib/server/jobs";
import { lookAtDevices } from "@/lib/server/notification-devices";
import { readReminders } from "@/lib/server/reminders";
import { remindersOn } from "@/lib/server/vapid";

const OFF = "Reminders are off on every phone, so none can reach you. Turn them on in Settings › Reminders.";

export async function listReminders(turn: OpenTurn): Promise<TurnOutcome | null> {
  const { client, admin, userId, question, req, clock } = turn;
  if (question !== req.text || !(asksForList(question) || asksWhenMedicine(question)) || !remindersOn()) return null;
  const read = await beforeDeadline(() => Promise.all([readReminders(client, userId), lookAtDevices(admin, userId, null).then(({ others }) => others)]), turn.replyDeadlineAt)
    .catch((error: unknown) => { console.error("coach reminder list failed", { error: errMsg(error) }); return null; });
  let content = "I could not read your reminders just now. Try again, or open Settings › Reminders.";
  if (read !== LATE && read !== null) {
    const [reminders, phones] = read, here = { today: localDateIn(clock.tz, new Date(clock.now)), zone: clock.tz };
    const waiting = reminders.filter(({ nextAt }) => nextAt !== null).map((one) => `• ${whenOf(one, here)}: ${one.text}`);
    content = !waiting.length ? "No reminder is waiting. Ask me for one, for example: remind me to stretch at 8."
      : [`${waiting.length === 1 ? "1 reminder is" : `${waiting.length} reminders are`} waiting:`, ...waiting, phones ? "Tell me which one to change or delete." : OFF].join("\n");
  }
  return {
    kind: "fast_path", content, messages: "plain", provenance: BY_APP, telemetry: async () => undefined,
    toolCalls: { calls: [], actions: [], suggestions: [], composed: [], fastPath: true },
    body: { suggestions: [], actions: [], draft: null, composed: [], fastPath: true, deflected: false, toolsUsed: [],
      model: { provider: "gemini", modelId: "" }, timings: { model: 0, ground: 0 } },
  };
}
