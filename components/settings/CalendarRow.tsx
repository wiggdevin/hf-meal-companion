"use client";
/** Google Calendar in Settings: connect it, see that it works, disconnect it. It draws nothing until the server says that one can be connected here. */
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import Button from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { AccountChanged, accountFetch, accountHandle, accountJson, AccountNotBound, onAccountGone } from "@/lib/device/account";
import { formatUnknownError, formatUserError, parseRetryAfterHeader } from "@/lib/errors/user-message";
import { readErrorBody } from "@/lib/health/feature-off";
import type { CalendarStatus } from "@/lib/server/google-calendar";
import { useOnline } from "@/lib/use-online";
import { Remove } from "./AiConnectorsSection";
import { ALERT, CAPTION, ROW_TITLE } from "./settings-styles";

const AGAIN = "Google did not finish the connection. Try again.", CONNECTIONS = "https://myaccount.google.com/connections";
/** What the callback of Google can say in `?calendar=`. A word that is not here gets the general line. */
const CAME_BACK = new Map([
  ["denied", "Nothing was connected, because Google did not get your permission."],
  ["not_allowed", "Nothing was connected, because Google did not get your permission for the calendar."],
  ["bad_state", "That page of Google was too old, or it was used before. Connect again."],
  ["signed_out", "You were signed out on the way, so nothing was connected. Connect again."],
]);
async function request<T>(method: "GET" | "POST" | "DELETE", body?: object): Promise<T> {
  const account = accountHandle();
  const res = await accountFetch(account, "/api/calendar", {
    method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (res.ok) return accountJson<T>(account, res);
  const { code, message } = await readErrorBody(res);
  throw new Error(formatUserError({ status: res.status, code, message, retryAfterSeconds: parseRetryAfterHeader(res.headers.get("retry-after")),
    subject: "Google Calendar", fallback: AGAIN }));
}
/** The answer of Google in the address, read once. It leaves the address, so a reload does not say it again. */
function cameBack(): string | null {
  const url = new URL(window.location.href), answer = url.searchParams.get("calendar");
  if (answer === null) return null;
  url.searchParams.delete("calendar");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  return answer;
}

export default function CalendarRow() {
  const online = useOnline(), row = useRef<HTMLDivElement>(null), connect = useButtonStatus(), answer = useRef<string | null | undefined>(undefined), forgets = useRef(0);
  const [status, setStatus] = useState<CalendarStatus | null>(null), [note, setNote] = useState<ReactNode>(null);
  const [asked, ask] = useReducer((n: number) => n + 1, 0), [check, setCheck] = useState<"failed" | "again" | null>(null);
  // Also while the phone is offline: the next person must not see the calendar of the one before.
  useEffect(() => onAccountGone(() => { forgets.current += 1; answer.current = null; setStatus(null); setNote(null); setCheck(null); }), []);
  // They can connect it in Safari and come back to the app.
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible") ask(); };
    document.addEventListener("visibilitychange", back); return () => document.removeEventListener("visibilitychange", back);
  }, []);
  useEffect(() => {
    if (answer.current === undefined) answer.current = cameBack();
    if (!online) return;
    const before = forgets.current; let live = true, later: ReturnType<typeof setTimeout> | undefined;
    void request<CalendarStatus>("GET").then((next) => {
      // An answer that was on its way when they disconnected is old.
      if (!live || before !== forgets.current) return;
      setStatus(next); setCheck(null);
      // The address holds only what Google sent back. Whether it is connected is what the server says.
      if (answer.current && answer.current !== "connected" && (!next.connected || next.lost)) setNote(CAME_BACK.get(answer.current) ?? AGAIN);
      else if (next.connected && !next.lost) setNote(null);
      answer.current = null;
    }, (error: unknown) => {
      if (!live || before !== forgets.current || error instanceof AccountChanged || error instanceof AccountNotBound) return;
      // Back from Google there is something to say, so one failure is not the end.
      if (answer.current && !asked) { later = setTimeout(ask, 3000); return; }
      setCheck("failed");
      if (answer.current && answer.current !== "connected") setNote(CAME_BACK.get(answer.current) ?? AGAIN);
    });
    return () => { live = false; clearTimeout(later); };
  }, [online, asked]);
  if (!status && check) return <div role="group" aria-label="Google Calendar" className="flex flex-col gap-2 py-3">
    <span className={ROW_TITLE}>Google Calendar</span>
    <span className={CAPTION}>Could not check whether your calendar is connected.</span>
    <div className="flex"><Button variant="secondary" size="sm" status={check === "again" ? "pending" : "idle"} disabled={!online}
      onClick={() => { setCheck("again"); ask(); }}>Try again</Button></div>
    {note && <p role="alert" className={`m-0 ${ALERT}`}>{note}</p>}
  </div>;
  if (!status?.configured) return null;

  const works = status.connected && !status.lost, inApp = window.jadasNative?.isNativeIOS === true;
  const start = async () => {
    setNote(null);
    const res = await connect.run(async () => window.location.assign((await request<{ url: string }>("POST", { returnTo: "/settings#health" })).url));
    if (!res.ok) setNote(formatUnknownError(res.error, { fallback: AGAIN }));
  };
  const forget = async () => {
    setNote(null);
    const { revoked } = await request<{ revoked: boolean }>("DELETE").catch((error: unknown) => {
      setNote(formatUnknownError(error, { fallback: "Your calendar is still connected. Try again." })); throw error;
    });
    forgets.current += 1; setStatus({ configured: true, connected: false, lost: false }); row.current?.focus();
    setNote(revoked ? null : <>The app forgot your calendar, but Google did not confirm it. Remove the app in{" "}
      <a href={CONNECTIONS} target="_blank" rel="noreferrer" className="underline">your Google account</a> too.</>);
  };
  return <div ref={row} tabIndex={-1} role="group" aria-label="Google Calendar" className="flex flex-col gap-2 py-3 outline-none">
    <span className={ROW_TITLE}>Google Calendar</span>
    <span className={CAPTION}>{works ? "Connected. Your coach plans meals and training around your busy times."
      : status.lost ? "Google ended the connection, so your coach cannot see when you are busy."
      : "Connect it, and your coach plans meals and training around your busy times."}</span>
    <span className={CAPTION}>Your coach and its AI model see when your main calendar is busy. They never see what, where or with whom.</span>
    {!works && inApp && <span className={CAPTION}>Google does not open here. Open {window.location.host} in Safari, sign in and connect it there.</span>}
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      {!works && !inApp && <Button variant="secondary" size="sm" status={connect.status} confirmLabel="Opening Google" errorLabel="Try again"
        disabled={!online} onClick={() => void start()}>{status.lost ? "Connect again" : "Connect"}</Button>}
      {status.connected && <Remove label="Disconnect" target="Google Calendar" disabled={!online} remove={forget} />}
    </div>
    {note && <p role="alert" className={`m-0 ${ALERT}`}>{note}</p>}
  </div>;
}
