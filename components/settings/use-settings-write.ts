"use client";
import { useRef } from "react";
import { useActionFeedback } from "@/components/ui/ActionFeedback";
import { currentAccountOrNull, isCurrent } from "@/lib/device/account";
import { refusalMessage } from "@/lib/targets/refusal";

export const SETTINGS_WRITE_FAILED = "Couldn't save that change — try again when you have a connection.";
/** `queue: false` hands every edit over at the tap, for a `send` that keeps the order itself. */
export function useSettingsWrite<P>(send: (patch: P) => void | Promise<unknown>, { queue: waits = true }: { queue?: boolean } = {}) {
  const feedback = useActionFeedback(), queue = useRef<Promise<unknown>>(Promise.resolve()), inFlight = useRef(0);
  function write(patch: P): void {
    const account = currentAccountOrNull();
    const run = () => new Promise<unknown>((res) => {
      if (account !== null && !isCurrent(account)) throw new Error("The account changed before this edit was sent.");
      res(send(patch));
    });
    const sent = !waits || inFlight.current === 0 ? run() : queue.current.catch(() => {}).then(run);
    inFlight.current += 1; queue.current = sent;
    void sent.finally(() => { inFlight.current -= 1; }).catch(() => {}); sent.catch(() => {});
    void feedback.run(() => sent, { kind: "commit", queue: true,
      failureMessage: (e) => refusalMessage(e, SETTINGS_WRITE_FAILED), stale: () => account !== null && !isCurrent(account) });
  }
  return { feedback, write };
}
