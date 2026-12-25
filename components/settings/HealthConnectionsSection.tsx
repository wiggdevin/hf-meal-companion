import Link from "next/link";
import type { DailyHealthResponse } from "@/lib/health/contract";
import { appleHealthConnectionState, type DailyFetch } from "@/lib/health-client";
import CalendarRow from "./CalendarRow";
import SettingsSection from "./Section";
import { CAPTION, ROW_TITLE } from "./settings-styles";

const relativeTime = (iso: string, now: Date) => {
  const m = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000)), h = Math.round(m / 60);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};
export function healthConnectionStatus(conn: "oura", sources: DailyHealthResponse["sources"], disabled: boolean, now = new Date()) {
  if (disabled) return "Not available yet";
  const active = sources.filter((s) => !s.revoked && s.kind === conn);
  if (!active.length) return "Not linked";
  const last = active.map((s) => s.last_received_at).filter((v): v is string => v !== null && Number.isFinite(Date.parse(v)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  return last ? `Linked · last sync ${relativeTime(last, now)}` : "Linked · waiting for first sync";
}
function ConnectionRow({ label, status, disabled, onOpen, action, detail }: {
  label: string; status: string; disabled: boolean; onOpen: () => void; action?: string; detail?: string | null;
}) {
  return <button type="button" onClick={onOpen} disabled={disabled}
    className="tap flex min-h-14 w-full items-center justify-between gap-4 px-5 py-2 text-left disabled:opacity-60">
    <span className="flex min-w-0 flex-col gap-0.5"><span className={ROW_TITLE}>{label}</span>
      <span className={CAPTION}>{status}</span>{detail && <span className={CAPTION}>{detail}</span>}</span>
    {action ? <span className="shrink-0 text-caption text-graphite">{action}</span>
      : <span aria-hidden="true" className="text-caption text-graphite">→</span>}
  </button>;
}
export default function HealthConnectionsSection({ daily, onManage }: { daily: DailyFetch | null; onManage: () => void }) {
  const sources = daily?.response?.sources ?? [], unavailable = daily?.disabled === true;
  const unsettled = daily === null ? "Checking…" : !unavailable && daily.response === null ? "Couldn’t check · try again online" : null;
  const cannotManage = unavailable || daily === null || daily.response === null || daily.offline;
  const apple = appleHealthConnectionState(sources, unavailable);
  return <SettingsSection anchor="health" title="Health connections"><div className="shell"><div className="surface flex flex-col">
    <ConnectionRow label="Apple Health" status={unsettled ?? apple.status} detail={unsettled ? null : apple.detail}
      action={unsettled ? undefined : apple.action} disabled={cannotManage} onOpen={onManage} />
    <div className="mx-5 border-t border-hairline" />
    <ConnectionRow label="Oura" status={unsettled ?? healthConnectionStatus("oura", sources, unavailable)}
      disabled={cannotManage} onOpen={onManage} />
    <div className="mx-5 border-t border-hairline empty:hidden"><CalendarRow /></div>
    <div className="mx-5 border-t border-hairline" />
    <Link href="/train" className={`tap flex min-h-14 items-center px-5 ${ROW_TITLE}`}>Open Train →</Link>
  </div></div></SettingsSection>;
}
