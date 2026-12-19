"use client";
import {
  accountFetch, accountHandle, accountJson, rethrowAccountChanged, type AccountHandle,
} from "@/lib/device/account";

export const TASTE_ENABLED_PATH = "/api/profile/taste/enabled";
export type TasteChipsAvailability = "enabled" | "disabled" | "unknown";
export async function readTasteChipsEnabled(
  opts: { fetchImpl?: typeof fetch; account?: AccountHandle } = {},
): Promise<TasteChipsAvailability> {
  try {
    const h = opts.account ?? accountHandle();
    const res = await accountFetch(h, TASTE_ENABLED_PATH,
      { cache: "no-store", credentials: "same-origin" }, { budget: "prefs", fetchImpl: opts.fetchImpl });
    if (res.status !== 200) return "unknown";
    const body = await accountJson<unknown>(h, res);
    const enabled = typeof body === "object" && body !== null ? (body as { enabled?: unknown }).enabled : undefined;
    return enabled === true ? "enabled" : enabled === false ? "disabled" : "unknown";
  } catch (e) {
    rethrowAccountChanged(e);
    return "unknown";
  }
}
