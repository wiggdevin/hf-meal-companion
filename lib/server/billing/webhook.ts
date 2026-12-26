import "server-only";
import { acceptsProviderMode } from "@/lib/billing/config";
import type { BillingProvider, ProviderEvent } from "@/lib/billing/contracts";

export type ReceivedEvent = "stored" | "duplicate" | "other_mode" | "refused";

/**
 * Verifies one signed request and stores its event. "other_mode" is a genuine event this environment does
 * not take, a test event in production above all; it is not stored. A failed `accept` rejects, so that the
 * caller answers with an error and the provider sends the event again.
 */
export async function receivePaymentEvent(
  raw: Uint8Array, signature: string,
  deps: {
    verifyEvent: BillingProvider["verifyEvent"];
    accept: (event: ProviderEvent) => Promise<"stored" | "duplicate">;
  },
): Promise<ReceivedEvent> {
  let event: ProviderEvent;
  try {
    event = deps.verifyEvent(raw, signature);
  } catch {
    // The error is dropped on purpose: a provider SDK puts the whole payload on it.
    return "refused";
  }
  return acceptsProviderMode(event.live) ? deps.accept(event) : "other_mode";
}
