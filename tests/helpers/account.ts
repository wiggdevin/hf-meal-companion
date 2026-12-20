/** Phase 9 §0.1 test account binding helper (default fixed UUID). */
import { bindAccount, unbindAccount, type AccountHandle } from "@/lib/device/account";
import { closeAllAccountDbs } from "@/lib/sync/idb";
export const TEST_USER = "11111111-1111-4111-8111-111111111111";
export async function resetTestAccount(userId: string = TEST_USER): Promise<AccountHandle> {
  await closeAllAccountDbs(); unbindAccount();
  return bindAccount(userId);
}
