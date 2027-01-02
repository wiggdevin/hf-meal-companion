"use client";
import { useEffect, useState } from "react";
import { readAccountItem, writeAccountItem } from "@/lib/device/account-storage";
import { accountFetch, accountHandle, accountJson, currentAccountOrNull, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
type Access = { epoch: number; enabled: boolean; unavailable: boolean };
/** `before`: the last answer on this phone was yes. The server still decides about each request, so a page may open on it while the next answer is not in. */
export type RecipeAccess = { enabled: boolean; loading: boolean; unavailable: boolean; before?: boolean; retry: () => void };
const LAST_ITEM = "recipe-access";
export function useRecipeAccess(): RecipeAccess {
  const [account, setAccount] = useState<AccountHandle | null>(null);
  const [access, setAccess] = useState<Access | null>(null);
  const [before, setBefore] = useState(false);
  const [retryVersion, setRetryVersion] = useState(0);
  useEffect(() => {
    const ready = onAccountReady((next) => { setAccount(next); setAccess(null); setBefore(readAccountItem(next, LAST_ITEM) === "yes"); });
    const gone = onAccountGone(() => { setAccount(null); setAccess(null); setBefore(false); });
    return () => { ready(); gone(); };
  }, []);
  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    let version = 0;
    const read = async () => {
      const request = ++version;
      try {
        const res = await accountFetch(account, "/api/recipes/access", { cache: "no-store", signal: controller.signal }, { budget: "prefs" });
        if (!res.ok) throw new Error("Recipe access could not be checked.");
        const body = await accountJson<{ enabled?: unknown }>(account, res);
        if (!controller.signal.aborted && request === version) {
          if (typeof body?.enabled !== "boolean") throw new Error("Recipe access response was invalid.");
          setAccess({ epoch: account.epoch, enabled: body.enabled, unavailable: false }); setBefore(body.enabled);
          writeAccountItem(account, LAST_ITEM, body.enabled ? "yes" : "no");
        }
      } catch {
        if (!controller.signal.aborted && request === version && currentAccountOrNull()?.epoch === account.epoch) {
          setAccess({ epoch: account.epoch, enabled: false, unavailable: true });
        }
      }
    };
    void read();
    const onVisible = () => { if (document.visibilityState === "visible") void read(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { controller.abort(); document.removeEventListener("visibilitychange", onVisible); };
  }, [account, retryVersion]);
  return {
    enabled: access?.epoch === account?.epoch && access?.enabled === true,
    loading: account === null ? currentAccountOrNull() !== null : access?.epoch !== account.epoch,
    unavailable: access?.epoch === account?.epoch && access?.unavailable === true, before,
    retry: () => { setAccess(null); setRetryVersion((v) => v + 1); },
  };
}
export async function recipeAccessForCurrentAccount(account: AccountHandle = accountHandle(), strict = false): Promise<boolean> {
  const res = await accountFetch(account, "/api/recipes/access", { cache: "no-store" }, { budget: "prefs" });
  const enabled = res.ok ? (await accountJson<{ enabled: boolean }>(account, res)).enabled : undefined;
  if (strict && typeof enabled !== "boolean") throw new Error("Couldn’t check your planned recipes. Reconnect and try again.");
  return enabled === true;
}
