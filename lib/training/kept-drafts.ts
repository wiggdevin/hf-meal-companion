// What was typed or picked on Train and not sent yet, so that opening another tab of the app does not lose it.
// Memory only, for one sign-in: a reload, a sign-out or another account drops it.
import { isCurrent, onAccountGone, type AccountHandle } from "@/lib/device/account";

const kept = new Map<string, unknown>();
onAccountGone(() => kept.clear());
const at = (h: AccountHandle, name: string) => `${h.userId}:${h.epoch}:${name}`;

export const readDraft = <T>(h: AccountHandle, name: string): T | null => (kept.get(at(h, name)) as T | undefined) ?? null;
export function keepDraft(h: AccountHandle, name: string, value: unknown): void {
  if (value === null || value === "" || !isCurrent(h)) kept.delete(at(h, name)); else kept.set(at(h, name), value);
}
