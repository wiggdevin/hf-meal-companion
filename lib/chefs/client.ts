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
type State<T> = { data: T | null; at: string | null; off: boolean; error: string | null; failed: string | null; clash: string | null; clashes: number };
const NOTHING = { data: null, at: null, off: false, error: null, failed: null, clash: null, clashes: 0 };
/** One page's data. With another `path`, such as a longer page, the old data stays until the new one is here (`loading`).
 *  `send` posts, keeps the answer as the new data and returns null, or says in words what is wrong. When the row had changed
 *  it reads the page again first, with the row of the body (`also`) wherever it went, so the next try is made on what the
 *  person sees. `again` may give the body to send once more at once, for a change that has nothing to do with what the person
 *  wrote. Answers can overtake each other: one that something newer overtook is not kept. */
export function useChefs<T>(path: string, again?: (body: object, was: T, now: T) => object | null) {
  const [state, setState] = useState<State<T>>(NOTHING), turn = useRef(0); // goes up with every read, and with every answer to a POST that was kept
  const read = useCallback((h: AccountHandle | null) => {
    turn.current += 1; const mine = turn.current;
    void askChefs<T>(path, undefined, h).then((got) => {
      if ((h && !isCurrent(h)) || turn.current !== mine) return;
      setState((was) => (got.ok ? { ...NOTHING, data: got.value, at: path } : { ...was, off: got.off, error: got.words, failed: path }));
    });
  }, [path]);
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
    const ready = onAccountReady(read), gone = onAccountGone(() => setState(NOTHING));
    return () => { ready(); gone(); };
  }, [read]);
  const send = async (body: object & { id?: string }): Promise<string | null> => {
    const h = currentAccountOrNull(), began = turn.current;
    const keep = (next: (was: State<T>) => State<T>) => {
      if (!h || !isCurrent(h)) return;
      if (turn.current !== began) latest.current(h); // read again: what started meanwhile may not hold this answer yet
      else { turn.current += 1; setState(next); }
    };
    let got = await askChefs<T>(path, body, h);
    if (!got.ok && got.changed) {
      const fresh = await askChefs<T>(body.id ? `${path}&also=${body.id}` : path, undefined, h);
      if (!fresh.ok) return got.words;
      const next = state.data && again ? again(body, state.data, fresh.value) : null;
      if (next) got = await askChefs<T>(path, next, h);
      if (!got.ok) {
        keep((was) => ({ ...NOTHING, data: fresh.value, at: path, clash: next ? null : LATEST, clashes: was.clashes + (next ? 0 : 1) }));
      }
      if (!got.ok && !next) return LATEST;
    }
    if (!got.ok) return got.words;
    const { value } = got;
    keep((was) => ({ ...NOTHING, data: value, at: path, clashes: was.clashes }));
    return null;
  };
  // An error is about the path it came from: another one starts without it.
  return { ...state, error: state.failed === path ? state.error : null, loading: state.at !== path && state.failed !== path, send, retry: () => { setState(NOTHING); read(currentAccountOrNull()); } };
}
