"use client";
/** The calendar that keeps itself up to date, in Settings. The server stores only a hash of the address, so the address is on the screen right after it is made and never again. */
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import AutoHeight from "@/components/ui/AutoHeight";
import Button, { buttonClasses } from "@/components/ui/Button";
import { useButtonStatus } from "@/components/ui/useButtonStatus";
import { AccountChanged, accountFetch, accountHandle, accountJson, AccountNotBound, onAccountGone } from "@/lib/device/account";
import { formatUnknownError, formatUserError, parseRetryAfterHeader } from "@/lib/errors/user-message";
import { readErrorBody } from "@/lib/health/feature-off";
import type { FeedStatus, NewFeed } from "@/lib/server/calendar-feed";
import { useOnline } from "@/lib/use-online";
import { Remove } from "./AiConnectorsSection";
import { ALERT, CAPTION, ROW_TITLE } from "./settings-styles";

const AGAIN = "That did not work. Try again.", OLD_ONE = "That did not work, and the old address may have ended. Make a new one.";
/** The server said no, so nothing changed. After any other failure it can have done what was asked. */
class Refused extends Error {}
async function request<T>(method: "GET" | "POST" | "PATCH" | "DELETE", body?: object): Promise<T> {
  const account = accountHandle();
  const res = await accountFetch(account, "/api/calendar/feed", {
    method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (res.ok) return accountJson<T>(account, res);
  const { code, message } = await readErrorBody(res);
  throw new (code && code !== "internal" ? Refused : Error)(formatUserError({ status: res.status, code, message, retryAfterSeconds: parseRetryAfterHeader(res.headers.get("retry-after")),
    subject: "Your calendar", fallback: AGAIN }));
}

export default function CalendarFeed() {
  const online = useOnline(), [busy, setBusy] = useState(false), idle = online && !busy, line = useRef<HTMLParagraphElement>(null), changes = useRef(0), make = useButtonStatus(), copy = useButtonStatus(), names = useButtonStatus();
  const [feed, setFeed] = useState<FeedStatus | null>(null), [path, setPath] = useState<string | null>(null), [ended, setEnded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null), [asked, ask] = useReducer((n: number) => n + 1, 0);
  // The next person on this phone must not see the address of the one before.
  useEffect(() => onAccountGone(() => { changes.current += 1; setFeed(null); setPath(null); setEnded(false); setProblem(null); }), []);
  useEffect(() => {
    if (!online) return;
    const before = changes.current; let live = true;
    // An answer that was on its way when they changed something is old.
    void request<FeedStatus>("GET").then((next) => { if (live && before === changes.current) { setFeed(next); setProblem((was) => was === OLD_ONE ? was : null); } }, (error: unknown) => {
      if (live && before === changes.current && !(error instanceof AccountChanged) && !(error instanceof AccountNotBound)) setProblem((was) => was ?? "Could not check whether this is on.");
    });
    return () => { live = false; };
  }, [online, asked]);
  // The pressed button is gone or changed, and the address can be read only now.
  useLayoutEffect(() => { if (path || ended) line.current?.focus(); }, [path, ended]);

  // One at a time: a late answer to the first would undo on the screen what the second did. When it is not sure that nothing happened, the server is asked what is true now.
  const change = async <T extends FeedStatus>(op: () => Promise<T>): Promise<T> => {
    setProblem(null); setBusy(true);
    try { const next = await op(); changes.current += 1; setFeed(next); return next; }
    catch (error) {
      if (!(error instanceof AccountChanged)) { setProblem(formatUnknownError(error, { fallback: AGAIN })); if (!(error instanceof Refused)) ask(); }
      throw error;
    } finally { setBusy(false); }
  };
  const start = async () => {
    try { setPath((await change(() => request<NewFeed>("POST"))).path); setEnded(false); }
    catch (error) { if (feed?.on && !(error instanceof Refused) && !(error instanceof AccountChanged)) { setPath(null); setProblem(OLD_ONE); line.current?.focus(); } throw error; }
  };
  const stop = async () => { await change(() => request<FeedStatus>("DELETE")); setPath(null); setEnded(true); };
  const inApp = window.jadasNative?.isNativeIOS === true, apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent), address = `${window.location.origin}${path}`;
  const words = feed === null ? "Your calendar app can follow your meals and planned workouts by itself."
    : !feed.available ? "Not available yet."
    : feed.on && path ? "Add this address to your calendar now. We do not keep the address itself, so we cannot show it again."
    : feed.on ? "On. Your calendar app looks for changes by itself. That can take a day. We cannot show the address again. Make a new one if you need it."
    : ended ? "Off. The address no longer works. Delete this calendar in your calendar app too."
    : "Turn it on to get a private address for your calendar app. It reads your meals and planned workouts there again and again, so a changed time moves in your calendar too.";
  return <div role="group" aria-labelledby="calendar-feed" className="border-t border-hairline pt-4"><AutoHeight><div className="flex flex-col gap-2">
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h3 id="calendar-feed" className={`m-0 ${ROW_TITLE}`}>Keep my calendar up to date</h3>
      {feed?.available && !feed.on && <Button variant="secondary" size="sm" status={make.status} errorLabel="Try again" disabled={!idle} onClick={() => void make.run(start)}>Turn on</Button>}
    </div>
    <p ref={line} tabIndex={-1} className={`m-0 outline-none ${CAPTION}`}>{words}</p>
    {feed?.on && path && <>
      <code className="well select-all break-all p-3 text-caption text-charcoal">{address}</code>
      <div className="flex flex-wrap gap-2">
        {apple && !inApp && <a href={address.replace(/^https?/, "webcal")} className={buttonClasses({ size: "sm" })}>Open in Calendar</a>}
        <Button variant="secondary" size="sm" status={copy.status} confirmLabel="Copied" errorLabel="Select it above" onClick={() => void copy.run(() => navigator.clipboard.writeText(address))}>Copy address</Button>
      </div>
      {inApp && <p className={`m-0 ${CAPTION}`}>On this iPhone, open Calendar, tap Calendars, Add Calendar, Add Subscription Calendar, and paste it.</p>}
      <p className={`m-0 ${CAPTION}`}>In Google Calendar on a computer, choose Other calendars, From URL, and paste it.
        Google shows it in the time zone of your account and uses your own reminder settings.</p>
      <p className={`m-0 ${CAPTION}`}>If you added the file from Add to Calendar before, delete those events. You would see each meal twice.</p>
    </>}
    {feed?.on && <>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col"><span id="calendar-names" className={ROW_TITLE}>Show names of meals and workouts</span>
          <span id="calendar-names-detail" className={CAPTION}>{feed.names ? "Meals saved in your plan show their name. The others stay Meal 2." : "It says only Meal 2 or Workout."}{" "}
            Anyone who has the address can read it, and so can the company behind your calendar.</span></div>
        <Button variant="secondary" size="sm" className="shrink-0" role="switch" aria-checked={feed.names} aria-labelledby="calendar-names" aria-describedby="calendar-names-detail"
          status={names.status} confirmLabel={feed.names ? "On" : "Off"} errorLabel="Try again" disabled={!idle}
          onClick={() => void names.run(() => change(() => request<FeedStatus>("PATCH", { names: !feed.names })))}>{feed.names ? "On" : "Off"}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Remove key={path} label="New address" disabled={!idle} remove={start} />
        <Remove label="Turn off" target="this calendar" disabled={!idle} remove={stop} />
      </div>
      <p className={`m-0 ${CAPTION}`}>A new address ends the old one at once.</p>
    </>}
    {problem && <p role="alert" className={`m-0 ${ALERT}`}>{problem}</p>}
    {problem && !feed && <div className="flex"><Button variant="secondary" size="sm" disabled={!online} onClick={() => { setProblem(null); ask(); }}>Try again</Button></div>}
  </div></AutoHeight></div>;
}
