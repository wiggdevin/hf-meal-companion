/** A second home, in localStorage, for what IndexedDB must not forget about a log when it has no room: that a send took it, and that it was deleted. */
import type { AccountHandle } from "@/lib/device/account";
import { readAccountItem, removeAccountItem, writeAccountItem } from "@/lib/device/account-storage";

export const [SPARE_SENDING, SPARE_DELETES] = ["log-sending", "log-deletes"] as const;
type Marks<T> = Record<string, T>;

export function readSpare<T>(h: AccountHandle, name: string): Marks<T> {
  try {
    const kept: unknown = JSON.parse(readAccountItem(h, name) ?? "{}");
    return kept && typeof kept === "object" && !Array.isArray(kept) ? kept as Marks<T> : {};
  } catch { return {}; }
}

export function writeSpare<T>(h: AccountHandle, name: string, marks: Marks<T>): void {
  if (Object.keys(marks).length) writeAccountItem(h, name, JSON.stringify(marks));
  else removeAccountItem(h, name);
}

export function dropSpare(h: AccountHandle, name: string, entryId: string): void {
  const marks = readSpare<unknown>(h, name);
  if (!(entryId in marks)) return;
  delete marks[entryId];
  writeSpare(h, name, marks);
}
