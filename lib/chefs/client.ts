"use client";
/** The phone's side of /api/chefs. Online only: nothing of it is kept on the device. */
import { useCallback, useEffect, useState } from "react";
import { httpUserError, jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import { accountFetch, currentAccountOrNull, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { formatUnknownError } from "@/lib/errors/user-message";

type Refused = { error?: string; message?: string };
type Answer<T> = { ok: true; value: T } | { ok: false; off: boolean; words: string };
const AGAIN = "That didn't work. Check your connection and try again.";

export async function askChefs<T>(path: string, body?: object, h: AccountHandle | null = currentAccountOrNull()): Promise<Answer<T>> {
  if (!h) return { ok: false, off: false, words: AGAIN };
  try {
    const res = await accountFetch(h, `/api/chefs${path}`, body ? jsonInit("POST", body) : { cache: "no-store" }, { budget: "prefs" });
    const got = await readBodyOrEmpty<T & Refused>(h, res);
    if (res.ok && got) return { ok: true, value: got };
    return { ok: false, off: got?.error === "chefs_unavailable" || got?.error === "not_found",
      words: httpUserError(res, "Chefs", AGAIN, { code: got?.error, message: got?.message }) };
  } catch (e) { return { ok: false, off: false, words: formatUnknownError(e, { subject: "Chefs", fallback: AGAIN }) }; }
}

type State<T> = { data: T | null; off: boolean; error: string | null };
const NOTHING = { data: null, off: false, error: null };
/** One page's data. `send` posts, keeps the answer as the new data and returns null, or says in words what is wrong. */
export function useChefs<T>(path: string) {
  const [state, setState] = useState<State<T>>(NOTHING);
  const read = useCallback((h: AccountHandle | null) => {
    void askChefs<T>(path, undefined, h).then((got) => {
      if (h && !isCurrent(h)) return;
      setState((was) => (got.ok ? { ...NOTHING, data: got.value } : { data: was.data, off: got.off, error: got.words }));
    });
  }, [path]);
  useEffect(() => {
    const ready = onAccountReady(read), gone = onAccountGone(() => setState(NOTHING));
    return () => { ready(); gone(); };
  }, [read]);
  const send = async (body: object): Promise<string | null> => {
    const h = currentAccountOrNull(), got = await askChefs<T>(path, body, h);
    if (!got.ok) return got.words;
    if (h && isCurrent(h)) setState({ ...NOTHING, data: got.value });
    return null;
  };
  return { ...state, send, retry: () => { setState(NOTHING); read(currentAccountOrNull()); } };
}
