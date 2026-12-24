import { AccountChanged, currentAccountOrNull, isCurrent, type AccountHandle } from "@/lib/device/account";
import { loggedFoodFor, mineAsDb, type DbFood, type DbPortion } from "@/lib/food-db";
import type { Food } from "@/lib/foods";
import { syncFoodPref } from "@/lib/foods/prefs-client";
import { committedEntry, outcomeFor } from "@/lib/log-commit-client";
import { accountFoodRowId, localOnlyCard, sheetPreview, type LogPick, type NotSent } from "@/lib/log/picked-commit";
import { commitOrDeferPickedFoods } from "@/lib/log/picked-deferred";
import { addExtra, upsertExtra } from "@/lib/store";
import type { LoggedFood, SlotId } from "@/lib/types";

export function pickForCard(picked: DbFood, card: LoggedFood, mine: Record<string, Food>): LogPick {
  const food = picked.sr === "their list" ? mine[picked.id] : undefined;
  return food ? { source: "account", food, card } : { source: "bundled", card };
}

export function sheetCard(
  picked: DbFood, portion: DbPortion, qty: number, extra: { id: string; at: string }, mine: Record<string, Food>,
): LoggedFood {
  const base = loggedFoodFor(picked, portion, qty, extra);
  const { grams, macros, massUnknown } = sheetPreview(pickForCard(picked, base, mine));
  return { ...base, grams, macros, ...(massUnknown ? { massUnknown } : {}) };
}

export function localOnlyMessage(result: NotSent): string {
  const names = [...new Set(result.picks.map((p) => p.card.name))];
  if (result.status === "unknown_weight" && names.length > 0) {
    return `Saved on this phone only. ${names.join(", ")} has no known weight.`;
  }
  if (result.status === "invalid_qty") return "Saved on this phone only. The amount could not be sent.";
  return "Saved on this phone only. It could not reach your account.";
}

export function labelCard(food: Food, at: Date): LoggedFood {
  const db = mineAsDb(food);
  const id = `${at.getTime().toString(36)}-${crypto.randomUUID().slice(0, 8)}-lbl`;
  return sheetCard(db, db.portions[0], 1, { id, at: at.toISOString() }, { [food.id]: food });
}

type LabelLog =
  | { kind: "committed"; date: string; entry: LoggedFood; message: string | null }
  | { kind: "local"; entry: LoggedFood; message: string }
  | { kind: "refused"; message: string }
  | { kind: "stopped" };

export async function logLabelFood(food: Food, slot: SlotId, at = new Date()): Promise<LabelLog> {
  const h = currentAccountOrNull();
  const logged = await commitLabelServing(food, slot, at, h);
  if (logged.kind === "stopped" || (h && !isCurrent(h))) return { kind: "stopped" };
  // Sync the pref after commit so both target the same user_foods row.
  if (h) void accountFoodRowId(food, h).then((userFoodId) => syncFoodPref(food, { account: h, userFoodId }));
  return logged;
}

async function commitLabelServing(food: Food, slot: SlotId, at: Date, account: AccountHandle | null): Promise<LabelLog> {
  const card = labelCard(food, at);
  try {
    const sent = await commitOrDeferPickedFoods({ picks: [{ source: "account", food, card }], slot, at, account });
    if (sent.status === "deferred") return { kind: "committed", date: sent.date, entry: sent.entry, message: null };
    if (sent.status !== "sent") return { kind: "local", entry: localOnlyCard(card), message: localOnlyMessage(sent) };
    const outcome = outcomeFor(sent.result);
    if (!outcome.keep) return { kind: "refused", message: outcome.message ?? "That did not log. Try again." };
    return { kind: "committed", date: sent.date, entry: committedEntry(sent.date, sent.entry), message: outcome.message };
  } catch (e) {
    if (e instanceof AccountChanged) return { kind: "stopped" };
    return { kind: "refused", message: "That did not log. Try again." };
  }
}

export type LabelPorts = {
  viewedDate: string; close: () => void; refresh: () => void; confirmLogged: () => void;
  notify: (notice: { tone: "success" | "error"; message: string }) => void;
};

export function settleLabelLog(logged: LabelLog, ports: LabelPorts): string | undefined {
  if (logged.kind === "refused") { ports.refresh(); return logged.message; }
  ports.close();
  if (logged.kind === "stopped") return undefined;
  if (logged.kind === "committed") upsertExtra(logged.date, logged.entry);
  else addExtra(ports.viewedDate, logged.entry);
  ports.refresh();
  if (logged.kind === "committed" && !logged.message) ports.confirmLogged();
  else if (logged.kind === "committed") ports.notify({ tone: "success", message: logged.message as string });
  else ports.notify({ tone: "error", message: logged.message });
  return undefined;
}

export const LABEL_STILL_SAVING = "Still saving the last one.";

export function labelAttempts() {
  let sheet = 0;
  let running = 0;
  let next = 0;
  return {
    opened(): void { sheet += 1; },
    async submit(run: (isCurrentSheet: () => boolean) => Promise<string | void>): Promise<string | void> {
      if (running !== 0) return LABEL_STILL_SAVING;
      const attempt = ++next;
      const from = sheet;
      running = attempt;
      try { return await run(() => sheet === from); }
      finally { if (running === attempt) running = 0; }
    },
  };
}
