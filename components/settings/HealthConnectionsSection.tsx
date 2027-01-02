import type { DailyHealthResponse } from "@/lib/health/contract";
import { appleHealthConnectionState, type DailyFetch } from "@/lib/health-client";
import { useCapabilities } from "@/components/CapabilitiesProvider";
import ActionRow from "./ActionRow";
import CalendarRow from "./CalendarRow";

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
export default function HealthConnectionsSection({ daily, onManage }: { daily: DailyFetch | null; onManage: () => void }) {
  const configured = useCapabilities().device?.ouraConfigured;
  const sources = daily?.response?.sources ?? [], unavailable = daily?.disabled === true;
  const unsettled = daily === null ? "Checking…" : !unavailable && daily.response === null ? "Couldn’t check · try again online" : null;
  const cannotManage = unavailable || daily === null || daily.response === null || daily.offline;
  const apple = appleHealthConnectionState(sources, unavailable);
  return <div className="flex flex-col">
    <ActionRow label="Apple Health" detail={unsettled ?? [apple.status, apple.detail].filter(Boolean).join(". ")}
      value={unsettled ? undefined : apple.action} disabled={cannotManage} aria-haspopup="dialog" onClick={onManage} />
    {(configured || sources.some(s => s.kind === "oura" && !s.revoked)) &&
      <ActionRow label="Oura" detail={unsettled ?? healthConnectionStatus("oura", sources, unavailable)}
        disabled={cannotManage} aria-haspopup="dialog" onClick={onManage} />}
    <ActionRow label="Import Oura readings" href="/routine#records" detail={configured ?
      "Use an Oura CSV or JSON export instead of linking a ring." :
      "Not linked · Live sync is unavailable here. Choose a CSV or JSON export."} />
    <CalendarRow />
  </div>;
}
