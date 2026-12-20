import { syncProfileSettings } from "@/lib/coach/apply-profile";
import { accountHandle, assertCurrent } from "@/lib/device/account";
import type { CuisineKey } from "@/lib/profile/cuisines";
import { loadStore, saveStoreFor } from "@/lib/store";

export type PlacePatch = { cuisines: CuisineKey[] } | { countryCode: string | null };

export async function savePlaceSetting(
  patch: PlacePatch,
  deps: { sync: typeof syncProfileSettings } = { sync: syncProfileSettings },
): Promise<void> {
  const h = accountHandle();
  const store = loadStore();
  await deps.sync({ ...store.settings, ...patch }, h, "cuisines" in patch ? ["cuisines"] : ["countryCode"]);
  assertCurrent(h);
  // Re-read after awaiting outbox enqueue so concurrent writes are preserved.
  const latest = loadStore();
  saveStoreFor(h, { ...latest, settings: { ...latest.settings, ...patch } });
}
