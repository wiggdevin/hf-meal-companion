"use client";
/** The phone's side of /api/chefs. Online only: nothing of it is kept on the device. */
import { useCallback, useEffect, useRef, useState } from "react";
import { httpUserError, jsonInit, readBodyOrEmpty } from "@/lib/client-http";
import { accountFetch, currentAccountOrNull, isCurrent, onAccountGone, onAccountReady, type AccountHandle } from "@/lib/device/account";
import { formatUnknownError } from "@/lib/errors/user-message";

type Refused = { error?: string; message?: string };
type Answer<T> = { ok: true; value: T } | { ok: false; off: boolean; words: string; changed?: boolean };
const AGAIN = "That didn't work. Check your connection and try again.";
const LATEST = "This changed somewhere else. Here is the latest. Check it and try again.";

export async function askChefs<T>(path: string, body?: object, h: AccountHandle | null = currentAccountOrNull()): Promise<Answer<T>> {
  if (!h) return { ok: false, off: false, words: AGAIN };
  try {
    const res = await accountFetch(h, `/api/chefs${path}`, body ? jsonInit("POST", body) : { cache: "no-store" }, { budget: "prefs" });
    const got = await readBodyOrEmpty<T & Refused>(h, res);
    if (res.ok && got) return { ok: true, value: got };
    return { ok: false, changed: got?.error === "chef_changed", off: got?.error === "chefs_unavailable" || got?.error === "not_found",
      words: httpUserError(res, "Chefs", AGAIN, { code: got?.error, message: got?.message }) };
  } catch (e) { return { ok: false, off: false, words: formatUnknownError(e, { subject: "Chefs", fallback: AGAIN }) }; }
}

/** `clashes` counts the answers that were refused because the row had changed; a form on the old row starts again with it. */
type State<T> = { data: T | null; at: string | null; off: boolean; error: string | null; clash: string | null; clashes: number };
const NOTHING = { data: null, at: null, off: false, error: null, clash: null, clashes: 0 };
/** One page's data. With another `path`, such as a longer page, the old data stays until the new one is here (`loading`), and
 *  an answer for the old path that comes late is not kept. `send` posts, keeps the answer as the new data and returns null, or
 *  says in words what is wrong. When the row had changed it reads the page again first, with the row of the body (`also`)
 *  wherever it went, so the next try is made on what the person sees. `again` may give the body to send once more at once,
 *  for a change that has nothing to do with what the person wrote. */
export function useChefs<T>(path: string, again?: (body: object, was: T, now: T) => object | null) {
  const [state, setState] = useState<State<T>>(NOTHING), now = useRef<{ path: string; read?: (h: AccountHandle | null) => void }>({ path });
  const read = useCallback((h: AccountHandle | null) => {
    void askChefs<T>(path, undefined, h).then((got) => {
      if ((h && !isCurrent(h)) || now.current.path !== path) return;
      setState((was) => (got.ok ? { ...NOTHING, data: got.value, at: path } : { ...was, off: got.off, error: got.words }));
    });
  }, [path]);
  useEffect(() => {
    now.current = { path, read };
    const ready = onAccountReady(read), gone = onAccountGone(() => setState(NOTHING));
    return () => { ready(); gone(); };
  }, [path, read]);
  const send = async (body: object & { id?: string }): Promise<string | null> => {
    const h = currentAccountOrNull(); let got = await askChefs<T>(path, body, h);
    if (!got.ok && got.changed) {
      const latest = await askChefs<T>(body.id ? `${path}&also=${body.id}` : path, undefined, h);
      if (!latest.ok) return got.words;
      const next = state.data && again ? again(body, state.data, latest.value) : null;
      if (next) got = await askChefs<T>(path, next, h);
      if (!got.ok && h && isCurrent(h) && now.current.path === path) {
        setState((was) => ({ ...NOTHING, data: latest.value, at: path, clash: next ? null : LATEST, clashes: was.clashes + (next ? 0 : 1) }));
      }
      if (!got.ok && !next) return LATEST;
    }
    if (!got.ok) return got.words;
    if (now.current.path !== path) now.current.read?.(h); // a longer page was asked for meanwhile
    else if (h && isCurrent(h)) setState((was) => ({ ...NOTHING, data: got.value, at: path, clashes: was.clashes }));
    return null;
  };
  return { ...state, loading: state.at !== path && state.error === null, send, retry: () => { setState(NOTHING); read(currentAccountOrNull()); } };
}
