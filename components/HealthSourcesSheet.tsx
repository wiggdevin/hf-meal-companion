"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { refreshOura } from "@/lib/oura/sync-client";
import { accountHandle } from "@/lib/device/account";
import Disclosure from "@/components/ui/Disclosure";
import Sheet from "@/components/Sheet";
import { connectOura, disconnectOura, issueToken, revokeToken } from "@/lib/health-client";
import { safeReturnTo } from "@/lib/health/oura-return";
import type { DailyHealthResponse } from "@/lib/health/contract";
import { APP_NAME } from "@/lib/brand";
import Notice from "@/components/ui/Notice";
import Button, { buttonClasses } from "@/components/ui/Button";
import NativeAppleHealthCard from "@/components/body/NativeAppleHealthCard";
import { lastSeen } from "@/lib/health/last-seen";
import { useOnline } from "@/lib/use-online";
import { CONFIRM_MS } from "@/components/ui/useButtonStatus";
import { formatUserError } from "@/lib/errors/user-message";
import { useCapabilities } from "@/components/CapabilitiesProvider";

type CopyStatus = "idle" | "copied" | "error";
type AppleSourceKind = "apple_health_shortcut" | "health_auto_export";
type IssuedCode = { kind: AppleSourceKind; token: string };

const sr = (type: string, value: number, unit: string, start: string, end: string, device_label: string) => ({
  type, value, unit, start_time: start, end_time: end,
  vendor_sample_id: `shortcut:${type}:2026-09-19`, vendor_updated_at: "2026-09-20T08:15:00-06:00", device_label,
});
const SHORTCUT_SAMPLE_JSON = JSON.stringify({
  source_kind: "apple_health_shortcut", sent_at: "2026-09-20T08:15:00-06:00", tz: "America/Denver",
  samples: [
    sr("step_count", 6241, "count", "2026-09-19T00:00:00-06:00", "2026-09-20T00:00:00-06:00", "Apple Watch"),
    sr("active_energy", 386, "kcal", "2026-09-19T00:00:00-06:00", "2026-09-20T00:00:00-06:00", "Apple Watch"),
    sr("body_mass", 57.7, "kg", "2026-09-19T07:12:00-06:00", "2026-09-19T07:12:00-06:00", "Apple Health"),
  ],
}, null, 2);

const ouraReturnTo = (): string | undefined => {
  const { pathname, search, hash, origin } = window.location;
  if (pathname === "/settings") return "/settings#health"; // The row that shows Oura.
  if (pathname !== "/train" && pathname !== "/body") return undefined;
  return safeReturnTo(`${pathname}${search}${hash}`, origin) ?? pathname;
};

/**
 * Where the Health apps on the phone send to. Null where the address does not last: a preview or a developer's
 * server (`site` is null), or a page on this machine. A page on the address of one deployment gets the
 * production address instead.
 */
export function ingestAddress(page: string, site?: string | null): string | null {
  if (site === null || !/^https:\/\/(?!localhost\b)/.test(page)) return null;
  return `${site && page.endsWith(".vercel.app") ? site : page}/api/health/ingest`;
}

export async function copyIssuedToken(token: string): Promise<CopyStatus> {
  try { await navigator.clipboard.writeText(token); return "copied"; } catch { return "error"; }
}

export const CopyTokenButton = ({ status, what, onCopy }: { status: CopyStatus; what?: string; onCopy: () => void }) => (
  <div className="flex flex-col items-start gap-2">
    <Button size="sm" status={status === "copied" ? "success" : status === "error" ? "error" : "idle"}
      confirmLabel="Copied" errorLabel="Try again" aria-label={what && `Copy ${what}`} onClick={onCopy}>Copy</Button>
    {status === "error" && (
      <p role="alert" className="m-0 text-tiny text-alert">Couldn&apos;t copy — select and copy manually.</p>
    )}
  </div>
);

export const healthSourceLabel = (source: DailyHealthResponse["sources"][number]): string => {
  const label = source.kind === "apple_health_shortcut" ? "Apple Health Shortcut"
    : source.kind === "health_auto_export" ? "Health Auto Export" : source.device_label ?? source.kind;
  return `${label}${source.revoked ? " · revoked" : ""}`;
};

function serverFailure(e: unknown): string | null {
  if (!(e instanceof Error) || e.name !== "HealthRequestError") return null;
  const err = e as Error & { status?: number; code?: string | null; serverMessage?: string | null; retryAfterSeconds?: number | null };
  return formatUserError({
    status: err.status, code: err.code, message: err.serverMessage, retryAfterSeconds: err.retryAfterSeconds,
    subject: "Apple Health", fallback: "That did not go through. Try again.",
  });
}

function CopyText({ text, what }: { text: string; what: string }) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  // Another Copy button can take over the clipboard, so "Copied" does not stay.
  useEffect(() => {
    if (status !== "copied") return;
    const timer = setTimeout(() => setStatus("idle"), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [status]);
  return <div className="flex flex-col items-start gap-2">
    <code className="select-all break-all text-tiny text-charcoal">{text}</code>
    <CopyTokenButton status={status} what={what} onCopy={() => void copyIssuedToken(text).then(setStatus)} />
  </div>;
}

const SendAddress = ({ address }: { address: string | null }) => <div className="mt-2">{address
  ? <CopyText text={address} what="address" />
  : "This is a test copy of the app, so its address will not last. Do this setup in the app you use every day."}</div>;

function IssuedCodeBlock({ token }: { token: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    ref.current?.focus({ preventScroll: true });
  }, [token]);
  return (
    <div ref={ref} tabIndex={-1} role="group" aria-labelledby={headingId}
      className="flex flex-col gap-2 border-t border-hairline pt-3 outline-none">
      <span id={headingId} role="status" className="text-tiny font-medium uppercase tracking-widest text-muted">
        Copy this connection code now — it is shown once
      </span>
      <CopyText text={token} what="connection code" />
    </div>
  );
}

const IssueCodeButton = ({ kind, busy, online, issued, onIssue }: {
  kind: AppleSourceKind; busy: boolean; online: boolean; issued: IssuedCode | null; onIssue: (kind: AppleSourceKind) => void;
}) => {
  const mine = issued?.kind === kind ? issued.token : null;
  return <>
    <Button disabled={busy || !online || mine !== null} onClick={() => onIssue(kind)}>
      {mine !== null ? "Code created, copy it below" : "Create connection code"}
    </Button>
    {mine !== null && <IssuedCodeBlock key={mine} token={mine} />}
  </>;
};

export function ConfirmButton({ label, confirmLabel, disabled, className = "", ariaLabel, onConfirm }: {
  label: string; confirmLabel: string; disabled: boolean; className?: string;
  ariaLabel?: (armed: boolean) => string; onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);
  const [wasDisabled, setWasDisabled] = useState(disabled);
  if (wasDisabled !== disabled) { setWasDisabled(disabled); if (disabled && armed) setArmed(false); }
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <Button variant="danger" size="sm" className={`shrink-0 whitespace-nowrap ${className}`.trim()}
      disabled={disabled} aria-label={ariaLabel?.(armed)}
      onClick={() => { if (!armed) { setArmed(true); return; } setArmed(false); onConfirm(); }}>
      {armed ? confirmLabel : label}
    </Button>
  );
}

const shortcutSteps = (address: string | null) => [
  <li key="1">Create a shortcut named <strong>Send Health to {APP_NAME}</strong>. Add <strong>Text</strong>, paste the one-time
    connection code, then add <strong>Set Variable</strong> named <strong>Connection Code</strong>.</li>,
  <li key="2">Add <strong>Date</strong> at <strong>Current Date</strong> and name it <strong>Now</strong>. Add <strong>Format Date</strong>
    twice: custom <code>yyyy-MM-dd&apos;T&apos;HH:mm:ssXXX</code> as <strong>Sent At</strong>, then custom <code>VV</code> as <strong>Time Zone</strong>.</li>,
  <li key="3">Add <strong>Adjust Date</strong> with <strong>Get Start of Day</strong> from Now as <strong>End</strong>. Add another
    <strong>Adjust Date</strong> subtracting one day as <strong>Start</strong>. Format Start as <code>yyyy-MM-dd</code> and name it <strong>Local Day</strong>.</li>,
  <li key="4">For Steps, add <strong>Find Health Samples</strong> between Start and End from Apple Watch when available, otherwise iPhone.
    Add <strong>Get Details of Health Sample</strong> → Value, <strong>Get Numbers from Input</strong>, and
    <strong>Calculate Statistics</strong> → Sum. Wrap it in <strong>If</strong> so an empty result adds nothing.</li>,
  <li key="5">Repeat step 4 for <strong>Active Energy</strong>. If there is no Watch reading, omit it; never insert zero.</li>,
  <li key="6">For weight, add <strong>Find Health Samples</strong> with Type <strong>Body Mass</strong>, the same window, Latest First, Limit 1.
    Get its Value and wrap it in <strong>If</strong>; use the latest value, not a sum.</li>,
  <li key="7">For each present metric, add a <strong>Dictionary</strong>, then <strong>Add to Variable</strong> named <strong>Samples</strong>.
    Use <code>shortcut:&lt;type&gt;:&lt;Local Day&gt;</code> for <code>vendor_sample_id</code> and Sent At for <code>vendor_updated_at</code>.</li>,
  <li key="8">Add a top-level <strong>Dictionary</strong>, then <strong>URL</strong> with the address below, then <strong>Get
    Contents of URL</strong>: POST, JSON, Authorization <code>Bearer &lt;Connection Code&gt;</code>, Content-Type <code>application/json</code>.
    Add <strong>Show Result</strong> for the first run.
    <SendAddress address={address} /></li>,
  <li key="9">Run once, allow Health access, and confirm <code>status: applied</code>. In Automation choose <strong>Time of Day</strong>,
    <strong>Run Shortcut</strong>, this shortcut, then <strong>Run Immediately</strong>.</li>,
];

export const HealthSourceRecipes = ({ shortcutUrl, busy, online, issued = null, address = null, onIssue }: {
  shortcutUrl: string | null; busy: boolean; online: boolean; issued?: IssuedCode | null; address?: string | null;
  onIssue: (kind: AppleSourceKind) => void;
}) => (
  <div className="flex flex-col gap-4">
    <section className="well flex flex-col gap-3 p-4">
      <h3 className="m-0 text-caption font-medium">Free (Shortcut) · needs your phone unlocked at the sync time</h3>
      <IssueCodeButton kind="apple_health_shortcut" busy={busy} online={online} issued={issued} onIssue={onIssue} />
      {shortcutUrl ? (
        <a href={shortcutUrl} target="_blank" rel="noreferrer" className={buttonClasses({ className: "self-start" })}>Add Shortcut</a>
      ) : <>
        <p className="m-0 text-caption">The ready-made Shortcut is not published yet</p>
        <Disclosure variant="row" title="Set up the Shortcut manually">
          <ol className="m-0 flex flex-col gap-3 pl-5 text-caption leading-5">{shortcutSteps(address)}</ol>
        </Disclosure>
      </>}
      <Disclosure variant="row" title="Sample Shortcut JSON">
        <pre className="m-0 max-w-full overflow-x-auto whitespace-pre-wrap break-words text-tiny">{SHORTCUT_SAMPLE_JSON}</pre>
      </Disclosure>
      <p className="m-0 text-caption">Apple may delay this while your phone is locked. Open Shortcuts and run it once if sync gets old.</p>
    </section>
    <section className="well flex flex-col gap-3 p-4">
      <h3 className="m-0 text-caption font-medium">Most reliable (Health Auto Export, paid app)</h3>
      <p className="m-0 text-caption">Premium is $1.99/month, $6.99/year, or $24.99 lifetime.</p>
      <IssueCodeButton kind="health_auto_export" busy={busy} online={online} issued={issued} onIssue={onIssue} />
      <ol className="m-0 flex flex-col gap-2 pl-5 text-caption leading-5">
        <li>Install Health Auto Export and Premium. Grant Steps, Active Energy, Weight &amp; Body Mass, and Sleep Analysis.</li>
        <li>Automations → Add Automation → REST API. Use the address below, POST, JSON, and Authorization <code>Bearer &lt;Connection Code&gt;</code>.
          <SendAddress address={address} /></li>
        <li>Choose Health Metrics and only those four metrics. Turn Summarize Data on, choose Day, Previous 7 Days, and turn Batch Requests off.</li>
        <li>Schedule it while your phone is normally unlocked or charging. Run Manual Export once and confirm <code>status: applied</code>.</li>
      </ol>
    </section>
  </div>
);

export default function HealthSourcesSheet({ sources, onClose, onChanged, appleOnly = false }: {
  sources: DailyHealthResponse["sources"]; onClose: () => void; onChanged: () => void; appleOnly?: boolean;
}) {
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = useOnline();
  const [workout, setWorkout] = useState(false);
  const [spo2, setSpo2] = useState(false);
  const [syncNote, setSyncNote] = useState("");
  const device = useCapabilities().device, ouraReady = device?.ouraConfigured;
  const oura = sources.find((s) => s.kind === "oura" && !s.revoked);
  const shortcutUrl = process.env.NEXT_PUBLIC_APPLE_HEALTH_SHORTCUT_URL?.trim() || null;
  const running = useRef(false);

  async function run(action: () => Promise<void>, notify = true) {
    if (running.current) return;
    running.current = true; setBusy(true); setError(null);
    try { await action(); if (notify) onChanged(); }
    catch (e) { setError(serverFailure(e) ?? "That did not go through. Try again when you have a connection."); }
    finally { running.current = false; setBusy(false); }
  }

  const permissions = <>
    <label className="flex min-h-11 items-center gap-2 text-caption">
      <input type="checkbox" checked={spo2} onChange={e => setSpo2(e.target.checked)} disabled={busy || !online} />
      Also request average blood oxygen during sleep (SpO₂)
    </label>
    <label className="flex min-h-11 items-center gap-2 text-caption">
      <input type="checkbox" checked={workout} onChange={e => setWorkout(e.target.checked)} disabled={busy || !online} />
      Also request workout summaries
    </label>
    <Button disabled={busy || !online} status={busy ? "pending" : "idle"}
      onClick={() => void run(() => connectOura(accountHandle(), { returnTo: ouraReturnTo(),
        ...(spo2 ? { spo2 } : {}), ...(workout ? { workout } : {}) }), false)}>{oura ? "Reconnect Oura" : "Connect Oura"}</Button>
  </>;
  return (
    <Sheet title={appleOnly ? "Apple Health setup" : "Health connections"} onClose={onClose}
      subtitle={appleOnly ? "Send Apple Health data from your iPhone." : ouraReady || oura ? "Connect Apple Health or Oura." : "Connect Apple Health."}>
      <div className="flex flex-col gap-4">
        {!online && <Notice tone="attention" title="These need a connection." />}
        <NativeAppleHealthCard onSynced={onChanged} />
        <HealthSourceRecipes shortcutUrl={shortcutUrl} busy={busy} online={online} issued={issued}
          address={ingestAddress(window.location.origin, device?.site)}
          onIssue={(kind) => void run(async () => {
            const { token } = await issueToken({
              kind, device_label: kind === "apple_health_shortcut" ? "Apple Health Shortcut" : "Health Auto Export",
              time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            });
            setIssued({ kind, token });
          })} />
        {sources.filter((s) => s.kind !== "oura").map((source) => (
          <div key={source.id} className="flex items-center justify-between gap-3">
            <span className="flex min-w-0 flex-col">
              <span className="text-caption font-normal text-graphite">{healthSourceLabel(source)}</span>
              {!source.revoked && <span className="text-tiny text-muted">last received {lastSeen(source.last_received_at)}</span>}
            </span>
            {!source.revoked && (
              <ConfirmButton label="Revoke" confirmLabel="Tap again to revoke" disabled={busy || !online}
                ariaLabel={(armed) => `${armed ? "Tap again to revoke" : "Revoke"} ${healthSourceLabel(source)}`}
                onConfirm={() => void run(() => revokeToken(source.id))} />
            )}
          </div>
        ))}
        {!appleOnly && (oura ? (
          <>
          {ouraReady && <>
            <Button className="self-start" disabled={busy || !online} onClick={() => void run(async () => {
              setSyncNote("Checking the past 30 days…");
              try { setSyncNote((await refreshOura(accountHandle(), false)).message); }
              catch { setSyncNote("Couldn’t reach Oura. Try again when online."); }
            })}>Sync Oura now</Button>
            {syncNote && <p role="status" className="m-0 text-caption">{syncNote}</p>}
            <details>
              <summary className="min-h-11 cursor-pointer py-2 text-caption">Change Oura permissions</summary>
              <p className="text-caption text-muted">Reconnecting replaces your current permissions. Check every optional reading you want to keep.</p>
              {permissions}
            </details>
          </>}
          <ConfirmButton label="Disconnect Oura" confirmLabel="Tap again to disconnect" className="self-start"
            disabled={busy || !online} onConfirm={() => void run(() => disconnectOura())} />
          </>
        ) : ouraReady && (
          permissions
        ))}
        {!appleOnly && <Link href="/routine#records" className="inline-flex min-h-11 items-center text-caption underline">
          Import Oura CSV or JSON in your private routine
        </Link>}
        {sources.some((s) => !s.revoked && (s.kind !== "oura" || !appleOnly)) && (
          <p className="m-0 text-tiny text-muted">Removing a connection stops new data. What it already sent stays in your history.</p>
        )}
        {error && <Notice tone="error" title={error} />}
      </div>
    </Sheet>
  );
}
