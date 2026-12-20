/** Queue meal-time / day-shift edits onto `user_settings` via the intent path. */
import type { AccountHandle } from "@/lib/device/account";
import { scheduleRowFromSettings } from "@/lib/plan-schedule";
import type { Settings } from "@/lib/types";
import { announceQueued, mutateUserSettings, USER_SETTINGS_KEY } from "./outbox";
import { opKind, SETTINGS_ENTITY } from "./settings-intents";

export async function queueScheduleEdit(
  h: AccountHandle, settings: Pick<Settings, "slotTimes" | "shiftMinutes">, now: number = Date.now(),
): Promise<void> {
  const columns = scheduleRowFromSettings(settings);
  await mutateUserSettings(h, (row) => {
    const rev = typeof row.rev === "number" ? row.rev : null;
    return {
      row: { ...row, ...columns },
      op: { op_id: crypto.randomUUID(), entity: SETTINGS_ENTITY, entity_id: USER_SETTINGS_KEY, kind: opKind(rev), base_rev: rev, payload: { ...columns }, client_ts: new Date(now).toISOString() },
      result: undefined,
    };
  }, now);
  announceQueued();
}
