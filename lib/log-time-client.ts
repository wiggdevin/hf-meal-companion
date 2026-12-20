import { accountHandle } from "@/lib/device/account";
import { retime } from "@/lib/coach/apply-entries";
export function saveExtraTime(date: string, id: string, time: string): Promise<void> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return retime(accountHandle(), id, date, time, tz);
}
