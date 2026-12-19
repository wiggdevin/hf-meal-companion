"use client";
/** Fire-and-forget client for `POST /api/foods/signals`. */
import { accountFetch, accountHandle, rethrowAccountChanged, type AccountHandle } from "@/lib/device/account";
import { SIGNAL_EVENTS_MAX, type FoodSignalEvent, type SignalKind, type SignalSurface } from "./signals";

export type FoodSignalInput = {
  slateId: string; surface: SignalSurface; kind: SignalKind; occasion: FoodSignalEvent["occasion"];
  chosenKey: string; offeredKeys: readonly string[]; rankingVersion: string;
};

export function localDateOf(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export const foodSignal = (input: FoodSignalInput, now: Date = new Date()): FoodSignalEvent => ({
  ...input, offeredKeys: [...input.offeredKeys], clientEventId: crypto.randomUUID(),
  at: now.toISOString(), localDate: localDateOf(now),
});

export async function sendFoodSignals(
  events: readonly FoodSignalEvent[], opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<boolean> {
  if (events.length === 0) return true;
  const h = opts.account ?? accountHandle();
  let ok = true;
  for (let i = 0; i < events.length; i += SIGNAL_EVENTS_MAX) {
    try {
      const response = await accountFetch(h, "/api/foods/signals", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ events: events.slice(i, i + SIGNAL_EVENTS_MAX) }),
      }, { budget: "timings", fetchImpl: opts.fetchImpl });
      ok = ok && response.status === 202;
    } catch (e) {
      rethrowAccountChanged(e);
      ok = false;
    }
  }
  return ok;
}
